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
    """Create a minimal silver DuckDB testing D2 sequence/NOT_EVALUABLE and C3 procedure scoring."""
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

    # D2 test cases for buyer 01111111111 (all awards ordered; >=5k applied to CURRENT award only):
    # 1. CPV3=451: D101 (€10k, NOT_EVALUABLE) -> D102 (€10k, CONSECUTIVE_FLAGGED); D104 is 452 so doesn't break 451
    # 2. CPV3=722: D201 (€10k, A) -> D202 (€3k <5k, B) -> D203 (€10k, A)
    #    Because D202 (<5k) stays in sequence, D203's predecessor is B -> ROTATED_DIFFERENT_SUPPLIER (NOT flagged!)
    # 3. CPV3=791: D301 (€3k <5k, A, EXEMPT_LT_5K) -> D302 (€10k, A, CONSECUTIVE_FLAGGED!) -> D303 (€3k <5k, A, EXEMPT_LT_5K)
    # 4. D2-B placeholder CPV 99999999 (SERVIZI): D401 (€12k, C, NOT_EVALUABLE) -> D402 (€12k, C, CONSECUTIVE_FLAGGED)
    # 5. D501 (€200k, D) so SUP_A stays below 50% D3 concentration
    #
    # C3 test cases (PROCEDURA APERTA, SETTORI ORDINARI SERVIZI -> EU threshold €221,000):
    # - Multi-lot procedure GC1 (buyer 02222222222, 3 lots, total €500k >= EU, lot €100k each, mixed windows 12d & 18d):
    #   * C301A (12d), C301B (18d), C301C (18d) -> MUST score ONCE as 1 STRONG procedure on C301A!
    # - Buyer collision test: buyer 03333333333 ALSO uses numero_gara='GC1' with 40d -> separate procedure!
    # - GC2 (buyer 02222222222, 1 lot, €300k, 20d) -> MODERATE (primary)
    # - GC3 (buyer 02222222222, 1 lot, €300k, 27d) -> WEAK (secondary only)
    # - Sub-EU 18d + twenty 40d baseline procedures so p10 sits <= 18d and 27d is WEAK-only
    tenders_rows = [
        ("D101", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "L1", "G1", "G1", "45110000-1", "45", "SETTORI ORDINARI", 10000, 10000, "2024-01-01", "2024-01-01", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D104", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "L4", "G3", "G3", "45210000-2", "45", "SETTORI ORDINARI", 10000, 10000, "2024-01-03", "2024-01-03", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D102", "2024_02", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "L2", "G2", "G2", "45110000-1", "45", "SETTORI ORDINARI", 10000, 10000, "2024-02-15", "2024-02-15", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D201", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "S1", "G4", "G4", "72200000-7", "72", "SETTORI ORDINARI", 10000, 10000, "2024-01-01", "2024-01-01", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D202", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "S2", "G5", "G5", "72200000-7", "72", "SETTORI ORDINARI", 3000, 3000, "2024-01-10", "2024-01-10", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D203", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "S3", "G6", "G6", "72200000-7", "72", "SETTORI ORDINARI", 10000, 10000, "2024-01-20", "2024-01-20", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D301", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "X1", "G7", "G7", "79100000-5", "79", "SETTORI ORDINARI", 3000, 3000, "2024-01-01", "2024-01-01", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D302", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "X2", "G8", "G8", "79100000-5", "79", "SETTORI ORDINARI", 10000, 10000, "2024-01-05", "2024-01-05", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D303", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "X3", "G8B", "G8B", "79100000-5", "79", "SETTORI ORDINARI", 3000, 3000, "2024-01-09", "2024-01-09", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D401", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "P1", "G9", "G9", "99999999", "99", "SETTORI ORDINARI", 12000, 12000, "2024-01-01", "2024-01-01", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D402", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "SERVIZI", "P2", "G10", "G10", "99999999", "99", "SETTORI ORDINARI", 12000, 12000, "2024-01-10", "2024-01-10", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        ("D501", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "FORNITURE", "F1", "G11", "G11", "30200000-1", "30", "SETTORI ORDINARI", 200000, 200000, "2024-01-15", "2024-01-15", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
        # Multi-lot C3 procedure GC1 (buyer 02222222222) with mixed lot windows (12d, 18d, 18d)
        ("C301A", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "LOT 1", "GARA MULTI", "GC1", "72200000-7", "72", "SETTORI ORDINARI", 500000, 100000, "2024-01-01", "2024-01-13", 12, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        ("C301B", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "LOT 2", "GARA MULTI", "GC1", "72200000-7", "72", "SETTORI ORDINARI", 500000, 150000, "2024-01-01", "2024-01-19", 18, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        ("C301C", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "LOT 3", "GARA MULTI", "GC1", "72200000-7", "72", "SETTORI ORDINARI", 500000, 120000, "2024-01-01", "2024-01-19", 18, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        # Same numero_gara='GC1' reused by a DIFFERENT buyer -> must stay independent!
        ("C3OTHER", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "ALTRO", "GARA ALTRO", "GC1", "72200000-7", "72", "SETTORI ORDINARI", 300000, 300000, "2024-01-01", "2024-02-10", 40, "03333333333", "COMUNE GAMMA", "0", "NON APPLICABILE", False),
        ("C302", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "LOT 2", "GARA 2", "GC2", "72200000-7", "72", "SETTORI ORDINARI", 300000, 300000, "2024-01-01", "2024-01-21", 20, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        ("C303", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "LOT 3", "GARA 3", "GC3", "72200000-7", "72", "SETTORI ORDINARI", 300000, 300000, "2024-01-01", "2024-01-28", 27, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        ("C3S1", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "SUB 1", "GS 1", "GS1", "72200000-7", "72", "SETTORI ORDINARI", 150000, 150000, "2024-01-01", "2024-01-19", 18, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
        ("C3S2", "2024_01", "COMPETITIVE", "PROCEDURA APERTA", "SERVIZI", "SUB 2", "GS 2", "GS2", "72200000-7", "72", "SETTORI ORDINARI", 150000, 150000, "2024-01-01", "2024-01-19", 18, "02222222222", "COMUNE BETA", "0", "NON APPLICABILE", False),
    ]
    # D2-SPLIT cluster (buyer 05555555555, supplier ...05, CPV group 452, LAVORI cap EUR 150k):
    #   S1 EUR 80k (Mar 1) + S2 EUR 75k (Mar 4) = EUR 155k >= cap, each award below it -> flagged on S1;
    #   S3 EUR 9k on May 1 (58 days after S2) -> D2-ROTATION; all three also trip D3 (100% share),
    #   so S3 carries D2-ROTATION + D3 = ONE buyer-supplier-pair family.
    tenders_rows.extend([
        ("S1", "2024_03", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "SPLIT 1", "GS1", "GSP1", "45230000-8", "45", "SETTORI ORDINARI", 80000, 80000, "2024-03-01", "2024-03-01", 0, "05555555555", "COMUNE EPSILON", "0", "NON APPLICABILE", False),
        ("S2", "2024_03", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "SPLIT 2", "GS2", "GSP2", "45230000-8", "45", "SETTORI ORDINARI", 75000, 75000, "2024-03-04", "2024-03-04", 0, "05555555555", "COMUNE EPSILON", "0", "NON APPLICABILE", False),
        ("S3", "2024_05", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "SPLIT 3", "GS3", "GSP3", "45230000-8", "45", "SETTORI ORDINARI", 9000, 9000, "2024-05-01", "2024-05-01", 0, "05555555555", "COMUNE EPSILON", "0", "NON APPLICABILE", False),
    ])
    # Multi-winner tender (negotiated, not Open/Restricted, no award row -> no C1/C3 effect):
    # primary_supplier_name must come from the same row as primary_supplier_key (MIN key).
    tenders_rows.append(
        ("M601", "2024_01", "COMPETITIVE", "PROCEDURA NEGOZIATA SENZA PREVIA PUBBLICAZIONE", "SERVIZI", "MULTI", "GM", "GM1", "72200000-7", "72", "SETTORI ORDINARI", 50000, 50000, "2024-01-01", "2024-01-01", 0, "04444444444", "COMUNE DELTA", "0", "NON APPLICABILE", False)
    )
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
        ("D303", "A9B", "90000000001", "CORP_11D", False, "FORNITORE A S.R.L.", "MONO", "IMPRESA"),
        ("D401", "A10", "90000000003", "CORP_11D", False, "FORNITORE C S.R.L.", "MONO", "IMPRESA"),
        ("D402", "A11", "90000000003", "CORP_11D", False, "FORNITORE C S.R.L.", "MONO", "IMPRESA"),
        ("D501", "A12", "90000000004", "CORP_11D", False, "FORNITORE D S.R.L.", "MONO", "IMPRESA"),
        ("S1", "S1", "90000000005", "CORP_11D", False, "FORNITORE E S.R.L.", "MONO", "IMPRESA"),
        ("S2", "S2", "90000000005", "CORP_11D", False, "FORNITORE E S.R.L.", "MONO", "IMPRESA"),
        ("S3", "S3", "90000000005", "CORP_11D", False, "FORNITORE E S.R.L.", "MONO", "IMPRESA"),
        ("M601", "M1", "90000000009", "CORP_11D", False, "AAA SECONDO S.R.L.", "MANDANTE", "IMPRESA"),
        ("M601", "M1", "00000000009", "CORP_11D", False, "ZETA PRIMO S.R.L.", "MANDATARIA", "IMPRESA"),
    ]
    con.executemany("INSERT INTO winners VALUES (?, ?, ?, ?, ?, ?, ?, ?)", winner_map)

    # C1: C301A corroborated single offer (co-occurs with STRONG C3 -> +1 bonus);
    #     C302 partecipanti says 1 offer but numero_offerte_ammesse says 3 -> SOURCE_CONFLICT, no bonus
    con.executemany(
        "INSERT INTO awards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            ("C301A", "AW1", "2024-03-01", 90000, 5.0, 1, 1, 0, None, "OEPV", "AGGIUDICATA", "0"),
            ("C302", "AW2", "2024-03-01", 280000, 5.0, 3, 3, 0, None, "OEPV", "AGGIUDICATA", "0"),
        ],
    )
    con.executemany(
        "INSERT INTO participant_summary VALUES (?, ?, ?, ?, ?, ?)",
        [("C301A", 1, 1, 1, 0, False), ("C302", 1, 1, 1, 0, False)],
    )
    # E1: two variants on C3B01 (SECONDARY execution cue), one on C3B02 (attribute only)
    con.executemany(
        "INSERT INTO variants VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
            ("C3B01", "X", "V1", "1", "LAVORI SUPPLEMENTARI", "2024-06-01", None),
            ("C3B01", "X", "V2", "2", "PROROGA TECNICA", "2024-08-01", None),
            ("C3B02", "X", "V3", "1", "LAVORI SUPPLEMENTARI", "2024-06-01", None),
        ],
    )
    con.close()


def test_synthetic_d2_sequence_not_evaluable_and_c3_procedure_scoring(tmp_path: Path) -> None:
    db_path = tmp_path / "synth.duckdb"
    out_json = tmp_path / "summary.json"
    _create_synthetic_rule_db(db_path)

    s = evaluate_rules(db_path, out_json)

    # D2 gap bands over the all-awards sequence (>=5k applied to the CURRENT award only):
    # - D102 45 days after D101 (same supplier, 451)       -> D2-ROTATION (> 30d)
    # - D203 rotated (722: A -> B(<5k) -> A)                 -> ROTATED_DIFFERENT_SUPPLIER
    # - D302 4 days after D301 (791, sum EUR 16k < cap)      -> SAME_SUPPLIER_LE7D, attribute only
    # - D402 9 days after D401 (placeholder CPV)             -> SAME_SUPPLIER_8_30D, attribute only
    # - S2 3 days after S1 (452, sum EUR 155k >= cap)        -> D2-SPLIT on S1, cluster ref on S2
    # - S3 58 days after S2                                  -> D2-ROTATION
    d2a = s["D2_rotation"]["D2A_verified_cpv"]
    assert d2a["flagged_cigs"] == 2  # D102, S3 (rotation only)
    assert d2a["denominator_evaluable_cigs"] == 5  # D102, D203, D302, S2, S3
    assert d2a["not_evaluable_cigs"] == 5  # D101, D104, D201, D501, S1
    assert d2a["same_supplier_by_gap_cigs"] == {"le_7d": 2, "d8_30": 0, "gt_30d_rotation": 2, "unknown_gap": 0}
    assert d2a["split"]["clusters_flagged"] == 1
    assert d2a["split"]["flagged_lead_cigs"] == 1
    d2b = s["D2_rotation"]["D2B_cpv_unavailable"]
    assert d2b["flagged_cigs"] == 0
    assert d2b["same_supplier_by_gap_cigs"]["d8_30"] == 1  # D402

    # C3 scored ONCE per (buyer_key, numero_gara):
    # - GC1 (3 lots, windows 12d/18d/18d) counts as 1 STRONG procedure (shortest=12d)
    # - C3OTHER (different buyer reusing GC1, 40d) does NOT collide
    c3 = s["C3_short_window_open_restricted"]
    assert c3["tier_strong_lt15_procedures"] == 1
    assert c3["tier_moderate_15_24_procedures"] == 1
    assert c3["tier_weak_25_29_procedures"] == 1
    assert c3["below_30d_reference_procedures"] == 3
    assert c3["procedures_with_mixed_lot_windows"] == 1
    assert c3["c3_primary_flagged_procedures"] == 2  # STRONG + MODERATE only
    assert c3["decile_only_secondary_procedures"] == 0

    con = duckdb.connect(str(db_path), read_only=True)
    statuses = dict(
        con.execute(
            "SELECT cig, d2_rotation_status FROM gold_triage_queue "
            "WHERE cig IN ('D101', 'D102', 'D202', 'D203', 'D301', 'D302', 'D303', 'D402', 'S1', 'S2', 'S3')"
        ).fetchall()
    )
    assert statuses == {
        "D101": "NOT_EVALUABLE",
        "D102": "CONSECUTIVE_FLAGGED",
        "D202": "EXEMPT_LT_5K",
        "D203": "ROTATED_DIFFERENT_SUPPLIER",
        "D301": "EXEMPT_LT_5K",
        "D302": "SAME_SUPPLIER_LE7D",
        "D303": "EXEMPT_LT_5K",
        "D402": "SAME_SUPPLIER_8_30D",
        "S1": "NOT_EVALUABLE",
        "S2": "SAME_SUPPLIER_LE7D",
        "S3": "CONSECUTIVE_FLAGGED",
    }

    def rules_of(cig: str) -> dict[str, str]:
        return dict(
            con.execute("SELECT rule_id, ui_role FROM gold_flag_events WHERE cig = ?", [cig]).fetchall()
        )

    assert rules_of("D102")["D2A_ROTATION_VERIFIED_CPV"] == "PRIMARY_FLAG"
    assert rules_of("D302") == {"D2_SHORT_GAP_REPEAT_ATTR": "ATTRIBUTE"}
    assert rules_of("D402") == {"D2_SHORT_GAP_REPEAT_ATTR": "ATTRIBUTE"}
    assert rules_of("S1")["D2A_SPLIT_VERIFIED_CPV"] == "PRIMARY_FLAG"
    assert rules_of("S2")["D2_SPLIT_CLUSTER_REF"] == "ATTRIBUTE"
    assert "D2A_SPLIT_VERIFIED_CPV" not in rules_of("S2")
    s3_rules = rules_of("S3")
    assert s3_rules["D2A_ROTATION_VERIFIED_CPV"] == "PRIMARY_FLAG"
    assert s3_rules["D3_BUYER_SUPPLIER_CONCENTRATION"] == "PRIMARY_FLAG"
    split_ev = json.loads(
        con.execute(
            "SELECT evidence_json FROM gold_flag_events WHERE cig = 'S1' AND rule_id = 'D2A_SPLIT_VERIFIED_CPV'"
        ).fetchone()[0]
    )
    assert split_ev["summed_value"] == 155000 and split_ev["art50_cap"] == 150000
    assert split_ev["cluster_cigs"] == ["S1", "S2"]

    # Indicator families: D2-ROTATION + D3 on the same pair count as ONE signal
    fam = dict(
        con.execute(
            "SELECT cig, (pair_buyer_flag_count, total_triage_signals, primary_families) FROM gold_triage_queue "
            "WHERE cig IN ('S1', 'S2', 'S3', 'D102', 'D302')"
        ).fetchall()
    )
    assert fam["S3"] == (1, 1, ["BUYER_SUPPLIER_PAIR"])
    assert fam["S1"] == (1, 1, ["BUYER_SUPPLIER_PAIR"])
    assert fam["S2"] == (1, 1, ["BUYER_SUPPLIER_PAIR"])  # D3 only; cluster ref adds nothing
    assert fam["D102"] == (1, 1, ["BUYER_SUPPLIER_PAIR"])
    assert fam["D302"] == (0, 0, [])

    # C1: corroborated single offer + STRONG C3 -> bonus; SOURCE_CONFLICT -> no single-offer, no bonus
    c1_q = dict(
        con.execute(
            "SELECT cig, (has_single_offer_attr, c1_provenance_badge, c1_cooccurrence_count, total_triage_signals) "
            "FROM gold_triage_queue WHERE cig IN ('C301A', 'C302')"
        ).fetchall()
    )
    assert c1_q["C301A"] == (True, "CORROBORATED", 1, 2)
    assert c1_q["C302"] == (False, "SOURCE_CONFLICT", 0, 1)
    assert rules_of("C302")["C1_SOURCE_CONFLICT_UNRESOLVED"] == "DIAGNOSTIC_BADGE"
    assert "C1_SINGLE_OFFER_ATTR" not in rules_of("C302")

    # E1: multi-variant = secondary execution cue (0 primary signals); single variant = attribute
    assert rules_of("C3B01") == {"E1_POST_AWARD_VARIANT": "SECONDARY_FLAG"}
    assert rules_of("C3B02") == {"E1_SINGLE_VARIANT_ATTR": "ATTRIBUTE"}
    e1_q = dict(
        con.execute(
            "SELECT cig, (total_triage_signals, secondary_flag_count) FROM gold_triage_queue "
            "WHERE cig IN ('C3B01', 'C3B02')"
        ).fetchall()
    )
    assert e1_q == {"C3B01": (0, 1), "C3B02": (0, 0)}

    # Regression: primary supplier name always belongs to primary supplier key on multi-winner CIGs
    m601 = con.execute(
        "SELECT winner_count, primary_supplier_key, primary_supplier_name FROM gold_triage_queue WHERE cig = 'M601'"
    ).fetchone()
    assert m601 == (2, "00000000009", "ZETA PRIMO S.R.L.")

    # Multi-lot C3 procedure puts ONLY 1 STRONG item (C301A) in queue; siblings get 0 signals + lot ref
    c3_q = dict(
        con.execute(
            "SELECT cig, (c3_below_30d_tier, total_triage_signals, secondary_flag_count) "
            "FROM gold_triage_queue WHERE cig IN ('C301A', 'C301B', 'C301C', 'C3OTHER', 'C302', 'C303')"
        ).fetchall()
    )
    assert c3_q["C301A"] == ("STRONG", 2, 0)  # C3 + corroborated C1 bonus
    assert c3_q["C301B"] == ("NONE", 0, 0)
    assert c3_q["C301C"] == ("NONE", 0, 0)
    assert c3_q["C3OTHER"] == ("NONE", 0, 0)
    # Below-EU procedures never receive a C3 decile cue
    assert con.execute(
        "SELECT COUNT(*) FROM gold_flag_events WHERE cig IN ('C3S1', 'C3S2')"
    ).fetchone()[0] == 0
    assert c3_q["C302"] == ("MODERATE", 1, 0)
    assert c3_q["C303"] == ("WEAK", 0, 1)

    ev_raw = con.execute(
        "SELECT evidence_json FROM gold_flag_events "
        "WHERE cig = 'C301A' AND rule_id = 'C3_SHORT_WINDOW_OPEN_RESTRICTED'"
    ).fetchone()[0]
    ev = json.loads(ev_raw)
    assert ev["lot_count"] == 3
    assert ev["lot_cigs"] == ["C301A", "C301B", "C301C"]
    assert ev["window_days_min"] == 12
    assert ev["window_days_max"] == 18
    assert ev["has_mixed_lot_windows"] is True

    # Sibling lot carries C3_PROCEDURE_LOT_REF attribute pointing to C301A
    sib_ev = con.execute(
        "SELECT ui_role, evidence_json FROM gold_flag_events "
        "WHERE cig = 'C301B' AND rule_id = 'C3_PROCEDURE_LOT_REF'"
    ).fetchone()
    assert sib_ev[0] == "ATTRIBUTE"
    assert json.loads(sib_ev[1])["representative_cig"] == "C301A"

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

    assert s["totals"]["tenders"] == 4647
    assert s["totals"]["awarded_cigs"] == 4223

    # D1 Art. 50 near-cap + buyer pattern
    assert s["D1_threshold_bunching"]["near_cap_90_cigs"] == 78
    assert s["D1_threshold_bunching"]["near_cap_95_cigs"] == 52
    assert s["D1_threshold_bunching"]["buyers_flagged"] == 10
    assert s["D1_threshold_bunching"]["cigs_in_flagged_buyers"] == 21

    # D2 over the all-awards sequence (>=5k current only). A single month cannot contain a
    # > 30-day D2-ROTATION gap: the 11 + 118 former "consecutive" hits are all <= 30 days.
    d2a = s["D2_rotation"]["D2A_verified_cpv"]
    assert d2a["flagged_cigs"] == 0
    assert d2a["denominator_evaluable_cigs"] == 100
    assert d2a["not_evaluable_cigs"] == 337
    assert d2a["same_supplier_by_gap_cigs"] == {"le_7d": 10, "d8_30": 1, "gt_30d_rotation": 0, "unknown_gap": 0}
    assert d2a["split"]["flagged_lead_cigs"] == 3
    d2b = s["D2_rotation"]["D2B_cpv_unavailable"]
    assert d2b["flagged_cigs"] == 0
    assert d2b["same_supplier_by_gap_cigs"]["le_7d"] == 104
    assert d2b["split"]["flagged_lead_cigs"] == 8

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
    assert c1["single_offer_total"] == 196  # 198 minus 2 unresolved SOURCE_CONFLICT

    # C2 hidden offline-only
    assert s["C2_all_but_one_excluded_hidden_ui"]["all_but_one_flagged"] == 0
    assert s["C2_all_but_one_excluded_hidden_ui"]["show_in_ui"] is False

    # C3 Open/Restricted short windows (procedure-level)
    c3 = s["C3_short_window_open_restricted"]
    assert c3["positive_above_eu_procedures"] == 119
    assert c3["below_30d_reference_procedures"] == 17
    assert c3["tier_strong_lt15_procedures"] == 2
    assert c3["tier_moderate_15_24_procedures"] == 7
    assert c3["tier_weak_25_29_procedures"] == 8
    assert c3["decile_le_p10_procedures"] == 15
    assert c3["c3_primary_flagged_procedures"] == 9  # STRONG + MODERATE only
    assert c3["decile_only_secondary_procedures"] == 3

    # E1 variants: 27 CIGs, only 3 multi-variant secondary cues
    assert s["E1_post_award_variants"]["variant_cigs"] == 27
    assert s["E1_post_award_variants"]["multi_variant_cigs"] == 3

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

    # D2 over all-awards sequence (>=5k current only) + evaluable denominators.
    # Former 1,960 D2-A "consecutive" CIGs split by gap: 1,064 <= 7d, 348 8-30d, 548 > 30d.
    d2a = s["D2_rotation"]["D2A_verified_cpv"]
    d2b = s["D2_rotation"]["D2B_cpv_unavailable"]
    assert d2a["flagged_cigs"] == 548
    assert d2a["denominator_evaluable_cigs"] == 14908
    assert d2a["not_evaluable_cigs"] == 19385
    assert d2a["same_supplier_by_gap_cigs"] == {"le_7d": 1064, "d8_30": 348, "gt_30d_rotation": 548, "unknown_gap": 0}
    assert d2a["split"]["clusters_flagged"] == 108
    assert d2a["split"]["flagged_lead_cigs"] == 105
    assert d2b["flagged_cigs"] == 58
    assert d2b["denominator_evaluable_cigs"] == 13887
    assert d2b["not_evaluable_cigs"] == 3430
    assert d2b["split"]["flagged_lead_cigs"] == 88

    # C1: unresolved SOURCE_CONFLICT (part=1 vs n_amm>=2) withheld from single-offer
    c1 = s["C1_single_offer_attribute"]
    assert c1["part_offers_eq1_withheld_source_conflict"] == 74
    assert c1["single_offer_total"] == 2816

    # E1: 495 variant CIGs, 38 multi-variant secondary cues
    assert s["E1_post_award_variants"]["multi_variant_cigs"] == 38

    # Queue scored by distinct indicator families
    q = s["triage_queue_cooccurrence"]
    assert (q["ge3_signals"], q["eq2_signals"], q["eq1_signal"]) == (0, 55, 1295)
    assert q["primary_family_cigs"] == {"BUYER_SUPPLIER_PAIR": 846, "BUYER_THRESHOLD": 382, "PROCEDURE_TIMING": 134}

    # C3 procedure-level scoring keyed on (buyer_key, numero_gara)
    c3 = s["C3_short_window_open_restricted"]
    assert c3["positive_above_eu_procedures"] == 1230
    assert c3["procedures_with_mixed_lot_windows"] == 4
    assert c3["below_30d_reference_procedures"] == 252
    assert c3["tier_strong_lt15_procedures"] == 31
    assert c3["tier_moderate_15_24_procedures"] == 103
    assert c3["tier_weak_25_29_procedures"] == 118
    assert c3["c3_primary_flagged_procedures"] == 134
    assert c3["decile_only_secondary_procedures"] == 0

    con = duckdb.connect(str(FULL_DB), read_only=True)
    # Only 31 STRONG procedure lead CIGs in the queue (not 66+ lots)
    assert con.execute(
        "SELECT COUNT(*) FROM gold_triage_queue WHERE c3_below_30d_tier = 'STRONG'"
    ).fetchone()[0] == 31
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
    # Regression: 0 queue rows whose primary_supplier_name belongs to a different co-winner
    assert con.execute("""
        SELECT COUNT(*) FROM gold_triage_queue q
        WHERE q.primary_supplier_key IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM winners w
            WHERE w.cig = q.cig AND w.supplier_key = q.primary_supplier_key
              AND w.supplier_name = q.primary_supplier_name)
    """).fetchone()[0] == 0
    con.close()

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
