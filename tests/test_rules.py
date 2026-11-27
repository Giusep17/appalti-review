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
        ("D102", "2024_01", "DIRECT_STANDALONE", "AFFIDAMENTO DIRETTO", "LAVORI", "L2", "G2", "G2", "45110000-1", "45", "SETTORI ORDINARI", 10000, 10000, "2024-01-05", "2024-01-05", 0, "01111111111", "COMUNE ALFA", "0", "NON APPLICABILE", False),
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
        ("M601", "M1", "90000000009", "CORP_11D", False, "AAA SECONDO S.R.L.", "MANDANTE", "IMPRESA"),
        ("M601", "M1", "00000000009", "CORP_11D", False, "ZETA PRIMO S.R.L.", "MANDATARIA", "IMPRESA"),
    ]
    con.executemany("INSERT INTO winners VALUES (?, ?, ?, ?, ?, ?, ?, ?)", winner_map)
    con.close()


def test_synthetic_d2_sequence_not_evaluable_and_c3_procedure_scoring(tmp_path: Path) -> None:
    db_path = tmp_path / "synth.duckdb"
    out_json = tmp_path / "summary.json"
    _create_synthetic_rule_db(db_path)

    s = evaluate_rules(db_path, out_json)

    # D2-A consecutive (all awards ordered, >=5k on current award only):
    # - D102 flagged (451: D101 -> D102; D104 is 452)
    # - D203 NOT flagged (722: A -> B(<5k) -> A; sub-5k B intervened!)
    # - D302 FLAGGED (791: A(<5k) -> A(10k); small award is predecessor!)
    # - D303 EXEMPT_LT_5K (791: A(10k) -> A(3k))
    d2a = s["D2_rotation"]["D2A_verified_cpv"]
    assert d2a["flagged_cigs"] == 2  # D102, D302
    assert d2a["denominator_evaluable_cigs"] == 3  # D102, D203, D302
    assert d2a["not_evaluable_cigs"] == 4  # D101, D104, D201, D501
    assert s["D2_rotation"]["D2B_cpv_unavailable"]["flagged_cigs"] == 1  # D402

    # C3 scored ONCE per (buyer_key, numero_gara):
    # - GC1 (3 lots, windows 12d/18d/18d) counts as 1 STRONG procedure (shortest=12d)
    # - C3OTHER (different buyer reusing GC1, 40d) does NOT collide
    c3 = s["C3_short_window_open_restricted"]
    assert c3["tier_strong_lt15_procedures"] == 1
    assert c3["tier_moderate_15_24_procedures"] == 1
    assert c3["tier_weak_25_29_procedures"] == 1
    assert c3["below_30d_reference_procedures"] == 3
    assert c3["procedures_with_mixed_lot_windows"] == 1

    con = duckdb.connect(str(db_path), read_only=True)
    # Check D2 statuses explicitly
    statuses = dict(
        con.execute(
            "SELECT cig, d2_rotation_status FROM gold_triage_queue "
            "WHERE cig IN ('D101', 'D102', 'D202', 'D203', 'D301', 'D302', 'D303')"
        ).fetchall()
    )
    assert statuses == {
        "D101": "NOT_EVALUABLE",
        "D102": "CONSECUTIVE_FLAGGED",
        "D202": "EXEMPT_LT_5K",
        "D203": "ROTATED_DIFFERENT_SUPPLIER",
        "D301": "EXEMPT_LT_5K",
        "D302": "CONSECUTIVE_FLAGGED",
        "D303": "EXEMPT_LT_5K",
    }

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
    assert c3_q["C301A"] == ("STRONG", 1, 0)
    assert c3_q["C301B"] == ("NONE", 0, 0)
    assert c3_q["C301C"] == ("NONE", 0, 0)
    assert c3_q["C3OTHER"] == ("NONE", 0, 0)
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

    # D2 Art. 49 consecutive rotation (all-awards sequence, >=5k current only, evaluable denominator)
    d2a = s["D2_rotation"]["D2A_verified_cpv"]
    assert d2a["flagged_cigs"] == 11
    assert d2a["denominator_evaluable_cigs"] == 100
    assert d2a["not_evaluable_cigs"] == 337
    assert s["D2_rotation"]["D2B_cpv_unavailable"]["flagged_cigs"] == 118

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

    # C3 Open/Restricted short windows (procedure-level)
    c3 = s["C3_short_window_open_restricted"]
    assert c3["positive_above_eu_procedures"] == 119
    assert c3["below_30d_reference_procedures"] == 17
    assert c3["tier_strong_lt15_procedures"] == 2
    assert c3["tier_moderate_15_24_procedures"] == 7
    assert c3["tier_weak_25_29_procedures"] == 8
    assert c3["decile_le_p10_procedures"] == 15

    # E1 variants
    assert s["E1_post_award_variants"]["variant_cigs"] == 27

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

    # D2 consecutive over all-awards sequence (>=5k current only) + evaluable denominators
    d2a = s["D2_rotation"]["D2A_verified_cpv"]
    d2b = s["D2_rotation"]["D2B_cpv_unavailable"]
    assert d2a["flagged_cigs"] == 1960
    assert d2a["denominator_evaluable_cigs"] == 14908
    assert d2a["not_evaluable_cigs"] == 19385
    assert d2b["flagged_cigs"] == 1106
    assert d2b["denominator_evaluable_cigs"] == 13887
    assert d2b["not_evaluable_cigs"] == 3430

    # C3 procedure-level scoring keyed on (buyer_key, numero_gara)
    c3 = s["C3_short_window_open_restricted"]
    assert c3["positive_above_eu_procedures"] == 1230
    assert c3["procedures_with_mixed_lot_windows"] == 4
    assert c3["below_30d_reference_procedures"] == 252
    assert c3["tier_strong_lt15_procedures"] == 31
    assert c3["tier_moderate_15_24_procedures"] == 103
    assert c3["tier_weak_25_29_procedures"] == 118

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
