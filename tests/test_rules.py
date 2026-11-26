"""Tests for M3 offline rule engine (March 2024 regression + full-year 2024) and dry-run Postgres seeder."""

from __future__ import annotations

import json
from pathlib import Path

import duckdb
import pytest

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

    # D2 Art. 49 verified CPV rotation
    assert s["D2_rotation"]["D2A_verified_cpv"]["flagged_pairs"] == 19
    assert s["D2_rotation"]["D2A_verified_cpv"]["flagged_cigs"] == 41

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

    # C3 Open/Restricted short windows
    assert s["C3_short_window_open_restricted"]["statutory_lt30"] == 15
    assert s["C3_short_window_open_restricted"]["decile_le_p10"] == 25

    # E1 variants
    assert s["E1_post_award_variants"]["variant_cigs"] == 27

    # Featured demo cases verified in triage queue:
    # 1) B0ACFF0E40: 13d open window + corroborated single offer co-occurrence (2 signals)
    # 2) B0D35C06FD: SOURCE_CONFLICT_FALSE_SINGLE_BID dismissal case (not flagged as single offer)
    con = duckdb.connect(str(MARCH_DB), read_only=True)
    b0ac = con.execute(
        "SELECT has_single_offer_attr, c1_provenance_badge, cig_flag_count, c1_cooccurrence_count, total_triage_signals "
        "FROM gold_triage_queue WHERE cig = 'B0ACFF0E40'"
    ).fetchone()
    assert b0ac == (True, "CORROBORATED", 1, 1, 2)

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

    s = json.loads(raw)
    assert s["totals"]["tenders"] == 76485
    assert s["totals"]["awarded_cigs"] == 72612
    assert s["C2_all_but_one_excluded_hidden_ui"]["show_in_ui"] is False

    # Ensure C2 never appears with show_in_ui = TRUE and isolated C1 never triggers total_triage_signals > 0
    con = duckdb.connect(str(FULL_DB), read_only=True)
    assert con.execute(
        "SELECT COUNT(*) FROM gold_flag_events WHERE rule_id = 'C2_ALL_BUT_ONE_EXCLUDED' AND show_in_ui = TRUE"
    ).fetchone()[0] == 0
    assert con.execute(
        "SELECT COUNT(*) FROM gold_triage_queue "
        "WHERE cig_flag_count = 0 AND pair_buyer_flag_count = 0 AND total_triage_signals > 0"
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
