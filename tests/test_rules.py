"""Tests for M3 offline rule engine (synthetic + March 2024 regression + full-year 2024) and dry-run Postgres seeder."""

from __future__ import annotations

import json
from pathlib import Path

import duckdb
import pytest

from pipeline.evaluate_rules import evaluate_rules
from pipeline.pii import contains_embedded_personal_cf
from pipeline.seed_postgres import export_seed_bundle

REPO_ROOT = Path(__file__).resolve().parents[1]
MARCH_DB = REPO_ROOT / "data" / "lombardia_2024_03.duckdb"
MARCH_MANIFEST = REPO_ROOT / "data" / "snapshot_manifest_2024_03.json"
MARCH_SUMMARY = REPO_ROOT / "data" / "rule_summary_2024_03.json"
FULL_DB = REPO_ROOT / "data" / "lombardia_2024.duckdb"
FULL_MANIFEST = REPO_ROOT / "data" / "snapshot_manifest_2024.json"
FULL_SUMMARY = REPO_ROOT / "data" / "rule_summary_2024.json"
LINEAGE_JSON = REPO_ROOT / "data" / "lineage_summary.json"


def _create_synthetic_rule_db(db_path: Path) -> None:
    """Create a minimal silver DuckDB testing D2 consecutive logic and C3 procedure-value tiers."""
    con = duckdb.connect(str(db_path))
    con.execute("""
        CREATE TABLE tenders (
            cig VARCHAR, source_month VARCHAR, proc_bucket VARCHAR,
            tipo_scelta_contraente VARCHAR, oggetto_principale_contratto VARCHAR,
            oggetto_lotto VARCHAR, oggetto_gara VARCHAR, numero_gara VARCHAR,
            cod_cpv VARCHAR, cpv_division VARCHAR, settore VARCHAR,
            importo_complessivo_gara DOUBLE, importo_lotto DOUBLE,
            data_pubblicazione DATE, data_scadenza_offerta DATE, window_days INTEGER,
            buyer_key VARCHAR, buyer_name VARCHAR,
            flag_urgenza VARCHAR, motivo_urgenza VARCHAR, is_pnrr_pnc BOOLEAN
        );
        CREATE TABLE awards (
            cig VARCHAR, id_aggiudicazione VARCHAR,
            data_aggiudicazione_definitiva DATE, importo_aggiudicazione DOUBLE,
            ribasso_aggiudicazione DOUBLE, num_imprese_offerenti INTEGER,
            numero_offerte_ammesse INTEGER, numero_offerte_escluse INTEGER,
            num_imprese_invitate INTEGER, criterio_aggiudicazione VARCHAR,
            esito VARCHAR, flag_proc_accelerata VARCHAR
        );
        CREATE TABLE winners (
            cig VARCHAR, id_aggiudicazione VARCHAR, supplier_key VARCHAR,
            supplier_cf_class VARCHAR, is_natural_person BOOLEAN,
            supplier_name VARCHAR, ruolo VARCHAR, tipo_soggetto VARCHAR
        );
        CREATE TABLE participant_summary (
            cig VARCHAR, participant_rows BIGINT, part_cf_count BIGINT,
            part_offer_count BIGINT, part_secondary_member_count BIGINT,
            only_secondary_roles_anomaly BOOLEAN
        );
        CREATE TABLE variants (
            cig VARCHAR, id_aggiudicazione VARCHAR, variant_key VARCHAR,
            cod_motivo_variante VARCHAR, motivo_variante VARCHAR,
            data_approvazione_variante DATE, data_atto_aggiuntivo DATE
        );
        CREATE TABLE cup_tags (cig VARCHAR, cup VARCHAR, source_as_of_date DATE);
    """)

    # D2 test cases for buyer B1:
    # - 3-digit CPV 451:
    #   * D101 (Jan 01, G1) -> SUP_A
    #   * D102 (Jan 05, G2) -> SUP_A (CONSECUTIVE! Must fire D2A_ROTATION_VERIFIED_CPV)
    #   * D103 (Jan 06, G2) -> SUP_A (same numero_gara G2 as D102 -> same consecutive procedure G2)
    # - 3-digit CPV 452 (same 2-digit div 45, different 3-digit group!):
    #   * D104 (Jan 03, G3) -> SUP_B (intervenes in 2-digit 45, does NOT break 451 consecutive!)
    # - 3-digit CPV 722 (non-consecutive repeat: A -> B -> A):
    #   * D201 (Jan 01, G4) -> SUP_A
    #   * D202 (Jan 10, G5) -> SUP_B
    #   * D203 (Jan 20, G6) -> SUP_A (NOT consecutive! Only repeat attribute, zero D2A flag!)
    # - Under EUR 5k exempt:
    #   * D301 (Jan 01, G7, €4000) -> SUP_A
    #   * D302 (Jan 05, G8, €4000) -> SUP_A (exempt < 5k)
    # - D2-B placeholder CPV 99999999 (consecutive SERVIZI):
    #   * D401 (Jan 01, G9, CPV 99999999) -> SUP_C
    #   * D402 (Jan 10, G10, CPV 99999999) -> SUP_C (CONSECUTIVE D2B secondary flag)
    #
    # C3 test cases (PROCEDURA APERTA, SETTORI ORDINARI SERVIZI -> EU threshold €221,000):
    # - C301: lot €100k < EU, BUT importo_complessivo_gara €500k >= EU! window=12d -> STRONG
    # - C302: lot €300k >= EU, window=20d -> MODERATE
    # - C303: lot €300k >= EU, window=27d -> WEAK (secondary only, not primary!)
    # - C304..C313: 10 baseline 40d open tenders so p10 > 29d isn't triggered for C303
    tenders_rows = [
        ("D101", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "L1", "G1", "G1", "45110000-1", "45", "SETTORI ORDINARI", 10000, 10000, "2024-01-01", "2024-01-01", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D104", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "L4", "G3", "G3", "45210000-2", "45", "SETTORI ORDINARI", 10000, 10000, "2024-01-03", "2024-01-03", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D102", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "L2", "G2", "G2", "45110000-1", "45", "SETTORI ORDINARI", 10000, 10000, "2024-01-05", "2024-01-05", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D201", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "S1", "G4", "G4", "72200000-7", "72", "SETTORI ORDINARI", 10000, 10000, "2024-01-01", "2024-01-01", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D202", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "S2", "G5", "G5", "72200000-7", "72", "SETTORI ORDINARI", 10000, 10000, "2024-01-10", "2024-01-10", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D203", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "S3", "G6", "G6", "72200000-7", "72", "SETTORI ORDINARI", 10000, 10000, "2024-01-20", "2024-01-20", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D301", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "X1", "G7", "G7", "79100000-5", "79", "SETTORI ORDINARI", 4000, 4000, "2024-01-01", "2024-01-01", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D302", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "X2", "G8", "G8", "79100000-5", "79", "SETTORI ORDINARI", 4000, 4000, "2024-01-05", "2024-01-05", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D401", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "P1", "G9", "G9", "99999999", "99", "SETTORI ORDINARI", 12000, 12000, "2024-01-01", "2024-01-01", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D402", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "P2", "G10", "G10", "99999999", "99", "SETTORI ORDINARI", 12000, 12000, "2024-01-10", "2024-01-10", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D501", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "FORNITURE", "F1", "G11", "G11", "30200000-1", "30", "SETTORI ORDINARI", 80000, 80000, "2024-01-15", "2024-01-15", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("C301", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "LOT 1", "GARA MULTI", "GC1", "72200000-7", "72", "SETTORI ORDINARI", 500000, 100000, "2024-01-01", "2024-01-13", 12, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        ("C302", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "LOT 2", "GARA 2", "GC2", "72200000-7", "72", "SETTORI ORDINARI", 300000, 300000, "2024-01-01", "2024-01-21", 20, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        ("C303", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "LOT 3", "GARA 3", "GC3", "72200000-7", "72", "SETTORI ORDINARI", 300000, 300000, "2024-01-01", "2024-01-28", 27, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        # Two sub-EU short tenders so procedure p10 sits around 18-20d (matching 2024 Lombardia) and 27d is WEAK-only
        ("C3S1", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "SUB 1", "GS 1", "GS1", "72200000-7", "72", "SETTORI ORDINARI", 150000, 150000, "2024-01-01", "2024-01-19", 18, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        ("C3S2", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "SUB 2", "GS 2", "GS2", "72200000-7", "72", "SETTORI ORDINARI", 150000, 150000, "2024-01-01", "2024-01-19", 18, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
    ]
    for i in range(1, 21):
        tenders_rows.append(
            (f"C3B{i:02d}", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", f"BASE {i}", f"GB {i}", f"GB{i}", "72200000-7", "72", "SETTORI ORDINARI", 300000, 300000, "2024-01-01", "2024-02-10", 40, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False)
        )
    con.executemany(
        "INSERT INTO tenders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        tenders_rows,
    )

    winner_map = [
        ("D101", "A1", "90000000001", "CORP_11D", False, "FORNITORE A S.R.L.", "MONO", "IMPRESA"),
        ("D104", "A4", "90000000002", "CORP_11D", False, "FORNITORE B S.R.L.", "MONO", "IMPRESA"),
        ("D102", "A2", "90000000001", "CORP_11D", False, "FORNITORE A S.R.L.", "MONO", "IMPRESA"),
        ("D201", "A5", "90000000001", "CORP_11D", False, "FORNITORE A S.R.L.", "MONO", "IMPRESA"),
        ("D202", "A6", "90000000002", "CORP_11D", False, "FORNITORE B S.R.L.", "MONO", "IMPRESA"),
        ("D203", "A7", "90000000001", "CORP_11D", False, "FORNITORE A S.R.L.", "MONO", "IMPRESA"),
        ("D301", "A8", "90000000001", "CORP_11D", False, "FORNITORE A S.R.L.", "MONO", "IMPRESA"),
        ("D302", "A9", "90000000001", "CORP_11D", False, "FORNITORE A S.R.L.", "MONO", "IMPRESA"),
        ("D401", "A10", "90000000003", "CORP_11D", False, "FORNITORE C S.R.L.", "MONO", "IMPRESA"),
        ("D402", "A11", "90000000003", "CORP_11D", False, "FORNITORE C S.R.L.", "MONO", "IMPRESA"),
        ("D501", "A12", "90000000004", "CORP_11D", False, "FORNITORE D S.R.L.", "MONO", "IMPRESA"),
    ]
    con.executemany("INSERT INTO winners VALUES (?, ?, ?, ?, ?, ?, ?, ?)", winner_map)
    con.close()


def test_synthetic_d2_consecutive_and_c3_procedure_value_tiers(tmp_path: Path) -> None:
    db_path = tmp_path / "synth.duckdb"
    out_json = tmp_path / "summary.json"
    _create_synthetic_rule_db(db_path)

    s = evaluate_rules(db_path, out_json)

    # D2-A consecutive (3-digit CPV): ONLY D102 fires (D104 is 452 so didn't break 451; D203 had B between A->B->A; D302 <5k)
    assert s["D2_rotation"]["D2A_verified_cpv"]["flagged_cigs"] == 1
    assert s["D2_rotation"]["D2A_verified_cpv"]["repeat_attr_cigs"] == 4  # D101, D102, D201, D203
    assert s["D2_rotation"]["D2A_verified_cpv"]["sensitivity_2digit_consecutive_cigs"] == 0  # D104 broke 2-digit 45!
    assert s["D2_rotation"]["D2B_cpv_unavailable"]["flagged_cigs"] == 1  # D402 only

    # C3: C301 above EU via importo_complessivo_gara (€500k > €221k despite €100k lot) -> STRONG (<15d)
    c3 = s["C3_short_window_open_restricted"]
    assert c3["tier_strong_lt15"] == 1
    assert c3["tier_moderate_15_24"] == 1
    assert c3["tier_weak_25_29"] == 1
    assert c3["below_30d_reference_total"] == 3

    con = duckdb.connect(str(db_path), read_only=True)
    # Non-consecutive repeat D203 has repeat attribute TRUE, D2_REPEAT_SUPPLIER_ATTR, and 0 primary signals
    d203 = con.execute(
        "SELECT has_repeat_supplier_attr, total_triage_signals, secondary_flag_count FROM gold_triage_queue WHERE cig = 'D203'"
    ).fetchone()
    assert d203 == (True, 0, 0)

    # Consecutive D102 has D2A primary signal
    d102 = con.execute(
        "SELECT has_repeat_supplier_attr, pair_buyer_flag_count, total_triage_signals FROM gold_triage_queue WHERE cig = 'D102'"
    ).fetchone()
    assert d102 == (True, 1, 1)

    # C3 tiers in queue: C301 STRONG (primary=1), C302 MODERATE (primary=1), C303 WEAK (primary=0, secondary=1)
    tiers = dict(
        con.execute(
            "SELECT cig, (c3_below_30d_tier, total_triage_signals, secondary_flag_count) "
            "FROM gold_triage_queue WHERE cig IN ('C301', 'C302', 'C303')"
        ).fetchall()
    )
    assert tiers["C301"] == ("STRONG", 1, 0)
    assert tiers["C302"] == ("MODERATE", 1, 0)
    assert tiers["C303"] == ("WEAK", 0, 1)

    # Wording check: NEVER use the word "breach" in any flag event or summary
    assert "breach" not in out_json.read_text(encoding="utf-8").lower()
    breach_rows = con.execute(
        "SELECT COUNT(*) FROM gold_flag_events "
        "WHERE LOWER(statutory_ref || ' ' || evidence_json || ' ' || benign_explanation) LIKE '%breach%'"
    ).fetchone()[0]
    assert breach_rows == 0
    con.close()


@pytest.mark.skipif(not MARCH_SUMMARY.exists(), reason="March 2024 M3 rule summary not built")
def test_march_2024_rule_regression_exact_parity() -> None:
    s = json.loads(MARCH_SUMMARY.read_text(encoding="utf-8"))

    # Exact March 2024 Lombardia regression parity
    assert s["totals"]["tenders"] == 4647
    assert s["totals"]["awarded_cigs"] == 4223

    # D1 Art. 50 near-cap + buyer pattern
    assert s["D1_threshold_bunching"]["near_cap_90_cigs"] == 78
    assert s["D1_threshold_bunching"]["near_cap_95_cigs"] == 52
    assert s["D1_threshold_bunching"]["buyers_flagged"] == 10
    assert s["D1_threshold_bunching"]["cigs_in_flagged_buyers"] == 21

    # D2 Art. 49 consecutive rotation (3-digit CPV group for D2-A, object for D2-B)
    assert s["D2_rotation"]["D2A_verified_cpv"]["flagged_pairs"] == 11
    assert s["D2_rotation"]["D2A_verified_cpv"]["flagged_cigs"] == 11
    assert s["D2_rotation"]["D2A_verified_cpv"]["repeat_attr_cigs"] == 30
    assert s["D2_rotation"]["D2B_cpv_unavailable"]["flagged_cigs"] == 117

    # D3 concentration
    assert s["D3_concentration"]["flagged_buyers"] == 34
    assert s["D3_concentration"]["flagged_cigs"] == 95

    # C1 flipped consortium-aware source of truth
    c1 = s["C1_single_offer_attribute"]
    assert c1["denominator_awarded_competitive"] == 417
    assert c1["part_offers_eq1"] == 198
    assert c1["corroborated"] == 69
    assert c1["noff1_contradicted_by_part_offers"] == 53
    assert c1["noff1_contradicted_by_both_part_and_namm"] == 51
    assert c1["noff_ge2_part_agree"] == 139
    assert c1["noff_ge2_total"] == 140

    # C2 hidden offline-only
    assert s["C2_all_but_one_excluded_hidden_ui"]["all_but_one_flagged"] == 0
    assert s["C2_all_but_one_excluded_hidden_ui"]["show_in_ui"] is False

    # C3 Open/Restricted short windows (procedure total value + below-30-day reference tiers)
    c3 = s["C3_short_window_open_restricted"]
    assert c3["above_eu_all"] == 225
    assert c3["below_30d_reference_total"] == 22
    assert c3["tier_strong_lt15"] == 2
    assert c3["tier_moderate_15_24"] == 11
    assert c3["tier_weak_25_29"] == 9
    assert c3["decile_le_p10"] == 25

    # E1 variants
    assert s["E1_post_award_variants"]["variant_cigs"] == 27

    # Featured demo cases verified in triage queue:
    # 1) B0ACFF0E40: 13d open window (STRONG) + corroborated single offer co-occurrence (2 signals)
    # 2) B0D35C06FD: SOURCE_CONFLICT_FALSE_SINGLE_BID dismissal case (not flagged as single offer)
    con = duckdb.connect(str(MARCH_DB), read_only=True)
    b0ac = con.execute(
        "SELECT has_single_offer_attr, c1_provenance_badge, c3_below_30d_tier, cig_flag_count, "
        "c1_cooccurrence_count, total_triage_signals "
        "FROM gold_triage_queue WHERE cig = 'B0ACFF0E40'"
    ).fetchone()
    assert b0ac == (True, "CORROBORATED", "STRONG", 1, 1, 2)

    b0d3 = con.execute(
        "SELECT has_single_offer_attr, c1_provenance_badge, has_false_single_bid_conflict, total_triage_signals "
        "FROM gold_triage_queue WHERE cig = 'B0D35C06FD'"
    ).fetchone()
    assert b0d3 == (False, "SOURCE_CONFLICT_FALSE_SINGLE_BID", True, 0)
    con.close()


@pytest.mark.skipif(not FULL_SUMMARY.exists(), reason="Full-year 2024 M3 rule summary not built")
def test_full_year_2024_rules_and_dry_run_seed(tmp_path: Path) -> None:
    raw = FULL_SUMMARY.read_text(encoding="utf-8")
    assert not contains_embedded_personal_cf(raw, strict_key_mode=False)
    assert "breach" not in raw.lower()

    s = json.loads(raw)
    assert s["totals"]["tenders"] == 76485
    assert s["totals"]["awarded_cigs"] == 72612
    assert s["C2_all_but_one_excluded_hidden_ui"]["show_in_ui"] is False

    # Verify consecutive D2 and procedure-value C3 full-year invariants
    assert s["D2_rotation"]["D2A_verified_cpv"]["flagged_cigs"] == 1937
    assert s["D2_rotation"]["D2B_cpv_unavailable"]["flagged_cigs"] == 1092
    assert s["C3_short_window_open_restricted"]["above_eu_all"] == 2219
    assert s["C3_short_window_open_restricted"]["below_30d_reference_total"] == 384
    assert s["C3_short_window_open_restricted"]["tier_strong_lt15"] == 66
    assert s["C3_short_window_open_restricted"]["tier_moderate_15_24"] == 167
    assert s["C3_short_window_open_restricted"]["tier_weak_25_29"] == 151

    # Ensure C2 never appears with show_in_ui = TRUE, isolated C1 never triggers total_triage_signals > 0,
    # and no flag event uses the word "breach"
    con = duckdb.connect(str(FULL_DB), read_only=True)
    assert con.execute(
        "SELECT COUNT(*) FROM gold_flag_events WHERE rule_id = 'C2_ALL_BUT_ONE_EXCLUDED' AND show_in_ui = TRUE"
    ).fetchone()[0] == 0
    assert con.execute(
        "SELECT COUNT(*) FROM gold_triage_queue "
        "WHERE cig_flag_count = 0 AND pair_buyer_flag_count = 0 AND total_triage_signals > 0"
    ).fetchone()[0] == 0
    assert con.execute(
        "SELECT COUNT(*) FROM gold_flag_events "
        "WHERE LOWER(statutory_ref || ' ' || evidence_json || ' ' || benign_explanation) LIKE '%breach%'"
    ).fetchone()[0] == 0
    con.close()

    # Dry-run Postgres seed export passes pre-seed PII gate cleanly
    seed_dir = tmp_path / "pg_seed"
    counts = export_seed_bundle(
        silver_db=FULL_DB,
        out_dir=seed_dir,
        manifest_json=FULL_MANIFEST,
        rule_summary_json=FULL_SUMMARY,
        lineage_json=LINEAGE_JSON if LINEAGE_JSON.exists() else None,
    )
    assert counts["triage_tenders"] == 76485
    assert counts["flag_events"] > 0
    assert counts["metadata_artifacts"] >= 2
    assert (seed_dir / "triage_tenders.csv").exists()
