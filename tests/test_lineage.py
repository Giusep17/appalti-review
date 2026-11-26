"""Tests for M2 counts-only delta lineage: parent-base guard, regeneration log, Oct/Nov counts."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from pipeline.lineage_demo import (
    ParentBaseMismatchError,
    parse_partecipanti_log,
    validate_delta_parent_base,
)
from pipeline.pii import contains_embedded_personal_cf

REPO_ROOT = Path(__file__).resolve().parents[1]
LINEAGE_JSON = REPO_ROOT / "data" / "lineage_summary.json"


def _write_sample_log(tmp_path: Path) -> Path:
    log = tmp_path / "partecipanti_csv_logCsv.csv"
    log.write_text(
        "identifier;nome_dataset;nome_risorsa;numero_righe;formato;data;ultimaModifica\n"
        "1;partecipanti;partecipanti_csv.csv;8044052;csv;15-01-2026;2026-01-23T14:20:48.867\n"
        "2;partecipanti;20250101-partecipanti_csv.csv;100000;csv;12-02-2024;2025-01-09T14:51:09.460\n"
        "3;partecipanti;20261001-partecipanti_csv.csv;451262;csv;15-01-2026;2026-10-05T10:22:16.000\n"
        "4;partecipanti;20261101-partecipanti_csv.csv;327708;csv;15-01-2026;2026-11-03T12:25:00.000\n"
        "5;partecipanti;20261101-partecipanti_csv.csv;327089;csv;15-01-2026;2026-11-03T14:40:32.000\n",
        encoding="utf-8",
    )
    return log


def test_parent_base_guard_rejects_mismatched_2025_delta(tmp_path: Path) -> None:
    log_info = parse_partecipanti_log(_write_sample_log(tmp_path))
    assert log_info["loaded_base_parent_date"] == "15-01-2026"
    assert log_info["regenerated_resource_count"] == 1

    # 2026 delta matches 15-01-2026 -> passes
    ok = validate_delta_parent_base(
        "20261101-partecipanti_csv.csv",
        log_info["loaded_base_parent_date"],
        log_info["by_resource"],
    )
    assert ok["guard_status"] == "PASSED"
    assert ok["version_count_in_log"] == 2
    assert ok["logged_rows"] == 327089

    # 2025 delta has parent base 12-02-2024 -> MUST refuse
    with pytest.raises(ParentBaseMismatchError, match="12-02-2024"):
        validate_delta_parent_base(
            "20250101-partecipanti_csv.csv",
            log_info["loaded_base_parent_date"],
            log_info["by_resource"],
        )

    # Unknown delta -> MUST refuse
    with pytest.raises(ParentBaseMismatchError, match="no entry"):
        validate_delta_parent_base(
            "20261201-partecipanti_csv.csv",
            log_info["loaded_base_parent_date"],
            log_info["by_resource"],
        )


@pytest.mark.skipif(not LINEAGE_JSON.exists(), reason="M2 lineage_summary.json not built")
def test_built_lineage_summary_invariants() -> None:
    raw = LINEAGE_JSON.read_text(encoding="utf-8")
    assert not contains_embedded_personal_cf(raw, strict_key_mode=False)

    data = json.loads(raw)
    assert data["merge_policy"] == "replace_by_cig_assumed"
    assert data["parent_base_guard"]["loaded_base_parent_date"] == "15-01-2026"
    assert data["parent_base_guard"]["mismatch_rejection_proof"]["guard_status"] == "REJECTED"
    assert data["parent_base_guard"]["mismatch_rejection_proof"]["delta_parent_base_date"] == "12-02-2024"

    audit = data["publication_log_audit"]
    assert audit["total_log_rows"] == 171
    assert audit["distinct_resources"] == 97
    assert audit["regenerated_resource_count"] == 26
    assert audit["nov_2026_regeneration_highlight"]["row_counts_by_version"] == [
        327708,
        327195,
        327100,
        327089,
    ]

    o_n = data["counts_only_comparisons"]["oct_vs_nov"]
    assert o_n["shared_cigs"] == 21656
    # Normalized CF sets (stripping case/whitespace/leading apostrophe) match on 21,617 / 21,656 (99.82%)
    assert o_n["exact_same"] == 21617
    assert data["cup_tag_provenance"]["as_of_date"] == "2026-11-03"
