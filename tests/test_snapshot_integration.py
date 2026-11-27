"""Integration & exhaustive PII leak tests against March 2024 (N=1) and full-year 2024 (N=12) snapshots."""

from __future__ import annotations

import json
from pathlib import Path

import duckdb
import pytest

from pipeline.config import REDACTED_PERSON_NAME
from pipeline.pii import (
    contains_embedded_personal_cf,
    has_freetext_title_leak,
    is_title_prefixed_entity_name,
)

REPO_ROOT = Path(__file__).resolve().parents[1]
MARCH_DB = REPO_ROOT / "data" / "lombardia_2024_03.duckdb"
MARCH_MANIFEST = REPO_ROOT / "data" / "snapshot_manifest_2024_03.json"
FULL_DB = REPO_ROOT / "data" / "lombardia_2024.duckdb"
FULL_MANIFEST = REPO_ROOT / "data" / "snapshot_manifest_2024.json"


def _assert_zero_pii_leakage(db_path: Path, manifest_path: Path) -> None:
    con = duckdb.connect(str(db_path), read_only=True)

    # 1. Persistent salt required on built non-test snapshots
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    salt_src = manifest["pii_masking"]["salt_source"]
    assert not salt_src.startswith("ephemeral"), f"Non-test snapshot used ephemeral salt: {salt_src}"

    # 2. Zero unmasked DITTA INDIVIDUALE rows
    for tbl in ("winners", "participants"):
        ditta_unmasked = con.execute(
            f"SELECT COUNT(*) FROM {tbl} WHERE is_natural_person = FALSE AND UPPER(tipo_soggetto) = 'DITTA INDIVIDUALE'"
        ).fetchone()[0]
        assert ditta_unmasked == 0, f"Unmasked DITTA INDIVIDUALE in {tbl}: {ditta_unmasked}"

    # 3. Every masked natural person has PERSON_ key and exact redacted name
    checks = [
        ("tenders", "buyer_key", "buyer_name", "buyer_is_natural_person"),
        ("winners", "supplier_key", "supplier_name", "is_natural_person"),
        ("participants", "participant_key", "participant_name", "is_natural_person"),
        ("subcontracts", "subcontractor_key", "subcontractor_name", "is_natural_person"),
    ]
    for tbl, key_col, name_col, flag_col in checks:
        bad_redaction = con.execute(
            f"SELECT COUNT(*) FROM {tbl} "
            f"WHERE {flag_col} = TRUE AND ({name_col} <> ? OR NOT STARTS_WITH({key_col}, 'PERSON_'))",
            [REDACTED_PERSON_NAME],
        ).fetchone()[0]
        assert bad_redaction == 0, f"Incomplete PII redaction in {tbl}"

    # 4. Exhaustive scan of EVERY VARCHAR column of EVERY table:
    #    - unanchored personal CF (strict on key columns & numero_gara; digit-or-checksum in free text)
    #    - zero unmasked title-prefixed entity names
    #    - zero title+name leaks in free-text fields
    for (tbl,) in con.execute("SHOW TABLES").fetchall():
        if tbl in ("snapshot_manifest", "gold_rule_summary"):
            continue
        col_specs = [(r[0], r[1]) for r in con.execute(f"DESCRIBE {tbl}").fetchall() if "VARCHAR" in r[1]]
        for col, col_type in col_specs:
            is_key_col = col.endswith("_key")
            expr = f"ARRAY_TO_STRING({col}, ',')" if col_type.endswith("[]") else col
            rows = con.execute(
                f"SELECT DISTINCT {expr} FROM {tbl} WHERE {col} IS NOT NULL AND {expr} <> ''"
            ).fetchall()
            for (val,) in rows:
                assert not contains_embedded_personal_cf(val, strict_key_mode=is_key_col), (
                    f"Embedded personal CF leak in {tbl}.{col}"
                )
                # buyer_name is a public body (schools are often named "IST. PROF. ..."): CF check only
                if col in ("supplier_name", "participant_name", "subcontractor_name"):
                    assert not is_title_prefixed_entity_name(val), (
                        f"Unmasked title-prefixed entity name in {tbl}.{col}"
                    )
                if col in ("oggetto_lotto", "oggetto_gara", "motivo_variante", "motivo_variante_raw"):
                    assert not has_freetext_title_leak(val), (
                        f"Unredacted professional title+name in {tbl}.{col}"
                    )

    # 5. Contracting authorities are masked ONLY on hard CF evidence (never as bare-name sole traders)
    masked_corp_buyers = con.execute(
        "SELECT COUNT(*) FROM tenders WHERE buyer_is_natural_person AND buyer_cf_class = 'CORP_11D'"
    ).fetchone()[0]
    assert masked_corp_buyers == 0, f"{masked_corp_buyers} public-body tenders masked as sole traders"

    con.close()

    # 6. Manifest JSON free of embedded personal CFs
    m_txt = manifest_path.read_text(encoding="utf-8")
    assert not contains_embedded_personal_cf(m_txt, strict_key_mode=False)


@pytest.mark.skipif(not MARCH_DB.exists(), reason="March 2024 N=1 snapshot not built")
def test_march_2024_regression_fixture_exact_parity() -> None:
    manifest = json.loads(MARCH_MANIFEST.read_text(encoding="utf-8"))
    sc = manifest["silver_counts"]

    assert manifest["months_loaded"] == ["2024_03"]
    assert sc["tenders"] == 4647
    assert sc["awarded_cigs"] == 4223
    assert sc["variant_cigs"] == 27
    assert sc["cup_tag_cigs"] == 463
    assert sc["direct_standalone_non_ordinary_settore"] == 0

    con = duckdb.connect(str(MARCH_DB), read_only=True)
    buckets = dict(
        con.execute("SELECT proc_bucket, COUNT(*) FROM tenders GROUP BY 1").fetchall()
    )
    assert buckets["DIRECT_STANDALONE"] == 2574
    assert buckets["DIRECT_OTHER"] == 1439
    assert buckets["COMPETITIVE"] == 634

    # Verify flipped C1 consortium-aware counts match DATA_CONTRACT / RED_FLAGS baseline
    c1 = con.execute("""
        WITH comp_aw AS (
            SELECT t.cig,
                   MAX(a.num_imprese_offerenti) AS n_off,
                   MAX(a.numero_offerte_ammesse) AS n_amm,
                   ANY_VALUE(p.part_offer_count) AS part_offers
            FROM tenders t
            JOIN awards a USING (cig)
            LEFT JOIN participant_summary p USING (cig)
            WHERE t.proc_bucket = 'COMPETITIVE'
            GROUP BY t.cig
        )
        SELECT
            COUNT(*) AS comp_aw,
            COUNT(*) FILTER (WHERE part_offers = 1) AS part_eq1,
            COUNT(*) FILTER (WHERE n_off = 1 AND part_offers >= 2) AS noff1_contradicted,
            COUNT(*) FILTER (WHERE n_off = 1 AND part_offers >= 2 AND n_amm >= 2) AS noff1_contradicted_both
        FROM comp_aw
    """).fetchone()
    assert c1 == (417, 198, 53, 51)
    con.close()

    _assert_zero_pii_leakage(MARCH_DB, MARCH_MANIFEST)


@pytest.mark.skipif(not FULL_DB.exists(), reason="Full-year 2024 N=12 snapshot not built")
def test_full_year_2024_snapshot_invariants() -> None:
    manifest = json.loads(FULL_MANIFEST.read_text(encoding="utf-8"))
    sc = manifest["silver_counts"]
    assert sc["tenders"] > 0
    assert sc["direct_standalone_non_ordinary_settore"] == 0

    expected_months = [f"2024_{m:02d}" for m in range(1, 13)]
    assert manifest["months_loaded"] == expected_months
    assert len(manifest["per_month_counts"]) == 12

    total_nationwide_rows = sum(m["raw_rows"] for m in manifest["per_month_counts"])
    assert total_nationwide_rows == 1_228_909

    by_month = {m["month"]: m["raw_rows"] for m in manifest["per_month_counts"]}
    assert by_month["2024_01"] == 40_382
    assert by_month["2024_12"] == 148_140
    assert by_month["2024_01"] < by_month["2024_12"]

    con = duckdb.connect(str(FULL_DB), read_only=True)
    assert con.execute("SELECT COUNT(*) - COUNT(DISTINCT cig) FROM tenders").fetchone()[0] == 0
    assert (
        con.execute(
            "SELECT COUNT(*) - COUNT(DISTINCT (cig, id_aggiudicazione)) FROM awards"
        ).fetchone()[0]
        == 0
    )

    non_ord = con.execute(
        "SELECT COUNT(*) FROM tenders WHERE proc_bucket = 'DIRECT_STANDALONE' AND settore <> 'SETTORI ORDINARI'"
    ).fetchone()[0]
    assert non_ord == 0, f"Found {non_ord} DIRECT_STANDALONE CIGs with settore <> SETTORI ORDINARI"
    con.close()

    _assert_zero_pii_leakage(FULL_DB, FULL_MANIFEST)
