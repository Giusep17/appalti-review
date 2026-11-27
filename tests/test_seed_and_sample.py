"""Seeder schema-drift guard, snapshot binding, and precision-sample export tests."""

from __future__ import annotations

import csv
from pathlib import Path

import pytest

from pipeline.precision_sample import COLUMNS, export_precision_sample
from pipeline.seed_postgres import (
    SEED_TABLE_SPECS,
    assert_postgres_schema,
    build_snapshot_binding,
    to_libpq_url,
)

REPO_ROOT = Path(__file__).resolve().parents[1]
FULL_DB = REPO_ROOT / "data" / "lombardia_2024.duckdb"


class _FakeCursor:
    def __init__(self, rows: list[tuple[str, str]]) -> None:
        self._rows = rows
        self.executed: list[str] = []

    def execute(self, sql: str) -> None:
        self.executed.append(sql)

    def fetchall(self) -> list[tuple[str, str]]:
        return self._rows


def test_seeder_never_runs_ddl_and_asserts_migrated_schema() -> None:
    source = (REPO_ROOT / "pipeline" / "seed_postgres.py").read_text(encoding="utf-8")
    assert "CREATE TABLE" not in source.upper()
    assert "POSTGRES_ANALYTIC_DDL" not in source

    expected = {"triage_tenders": ["cig", "total_triage_signals"], "metadata_artifacts": ["artifact_key"]}
    ok = _FakeCursor(
        [
            ("triage_tenders", "cig"),
            ("triage_tenders", "total_triage_signals"),
            ("triage_tenders", "extra_column"),
            ("metadata_artifacts", "artifact_key"),
        ]
    )
    assert_postgres_schema(ok, expected)
    assert "information_schema.columns" in ok.executed[0]

    drift = _FakeCursor([("triage_tenders", "cig")])
    with pytest.raises(RuntimeError, match="prisma migrate deploy") as exc:
        assert_postgres_schema(drift, expected)
    assert "triage_tenders missing columns ['total_triage_signals']" in str(exc.value)
    assert "missing table metadata_artifacts" in str(exc.value)
    assert {name for name, _ in SEED_TABLE_SPECS} >= {"triage_tenders", "flag_events"}


def test_snapshot_binding_is_stable_and_descriptive() -> None:
    manifest = {
        "region": "SEZIONE REGIONALE LOMBARDIA",
        "months_loaded": ["2024_01", "2024_12"],
        "built_utc": "2026-11-27T10:00:00Z",
    }
    summary = {"schema_version": "1.3", "evaluated_utc": "2026-11-27T10:05:00Z"}
    binding = build_snapshot_binding(manifest, summary)
    assert binding == {
        "snapshot_id": "lombardia-2024_01..2024_12@2026-11-27T10:00:00Z",
        "rule_version": "rules-v1.3@2026-11-27T10:05:00Z",
    }
    assert build_snapshot_binding(manifest, summary) == binding


@pytest.mark.skipif(not FULL_DB.exists(), reason="Full-year 2024 snapshot not built")
def test_precision_sample_is_balanced_and_blank_for_labelling(tmp_path: Path) -> None:
    out = tmp_path / "precision_sample.csv"
    rows = export_precision_sample(FULL_DB, out)
    assert len(rows) == 30
    assert len({r["cig"] for r in rows}) == 30
    by_indicator: dict[str, int] = {}
    for r in rows:
        by_indicator[r["indicator"]] = by_indicator.get(r["indicator"], 0) + 1
    assert by_indicator == {"C3": 6, "D1": 6, "D2-SPLIT": 6, "D2-ROTATION": 6, "D3": 6}
    with out.open(encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        assert tuple(reader.fieldnames or ()) == COLUMNS
        for r in reader:
            assert r["verified_source_url"] == "" and r["verdict"] == "" and r["notes"] == ""
            assert not r["primary_supplier_key"].startswith("PERSON_")


def test_prisma_urls_are_normalised_for_psycopg() -> None:
    assert to_libpq_url("postgresql://u:p@localhost:5433/db?schema=public") == "postgresql://u:p@localhost:5433/db"
    pooled = to_libpq_url(
        "postgresql://u:p@ep-x-pooler.neon.tech/db?sslmode=require&pgbouncer=true&connection_limit=1"
    )
    assert pooled == "postgresql://u:p@ep-x-pooler.neon.tech/db?sslmode=require"
    assert "search_path%3Danalytics" in to_libpq_url("postgresql://u:p@h/db?schema=analytics")
