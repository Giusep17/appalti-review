"""M3 Idempotent Offline Postgres / Neon Seeder (and PII-Verified Dry-Run Exporter).

Seeds ONLY curated, PII-masked Lombardia tables into Postgres (Neon), never touching
the transactional analyst writeback tables (`review_cases`, `review_events`). Runs an
automated pre-seed zero-PII gate before writing any export or opening any DB connection.
The schema is owned by Prisma migrations; this module asserts it and never runs DDL.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import duckdb

from pipeline.pii import (
    contains_embedded_personal_cf,
    has_freetext_title_leak,
    is_title_prefixed_entity_name,
)

# Curated read-only analytic tables exported/seeded into Postgres
SEED_TABLE_SPECS: tuple[tuple[str, str], ...] = (
    (
        "triage_tenders",
        """
        SELECT
            cig, source_month, proc_bucket, tipo_scelta_contraente,
            oggetto_principale_contratto, oggetto_lotto, cod_cpv, cpv_division,
            cpv_group, importo_complessivo_gara, importo_lotto, importo_aggiudicazione,
            effective_value, data_pubblicazione, data_scadenza_offerta, window_days,
            data_aggiudicazione_definitiva, buyer_key, buyer_name,
            winner_count, primary_supplier_key, primary_supplier_name,
            has_natural_person_winner, is_pnrr_pnc, cup_count,
            has_single_offer_attr, c1_provenance_badge, c1_structural_tag,
            has_false_single_bid_conflict, is_near_cap_attr, d2_rotation_status,
            has_repeat_supplier_attr, c3_below_30d_tier, variant_count,
            cig_flag_count, pair_buyer_flag_count, secondary_flag_count,
            c1_cooccurrence_count, total_triage_signals,
            to_json(ui_rule_ids)::VARCHAR AS ui_rule_ids_json
        FROM gold_triage_queue
        ORDER BY total_triage_signals DESC, secondary_flag_count DESC, effective_value DESC, cig ASC
        """,
    ),
    (
        "flag_events",
        """
        SELECT cig, rule_id, rule_scope, ui_role, show_in_ui, statutory_ref,
               evidence_json, benign_explanation
        FROM gold_flag_events
        ORDER BY cig, rule_id
        """,
    ),
    (
        "buyer_d1_patterns",
        """
        SELECT buyer_key, buyer_name, standalone_awards, near_cap_90_count,
               near_cap_95_count, over_cap_count, total_standalone_value,
               near_cap_value, near_cap_share, ratio_vs_regional_base,
               is_buyer_bunching_flagged
        FROM gold_buyer_d1_patterns
        WHERE near_cap_90_count >= 1
        ORDER BY is_buyer_bunching_flagged DESC, near_cap_90_count DESC, near_cap_share DESC, buyer_key ASC
        """,
    ),
    (
        "buyer_supplier_patterns",
        """
        SELECT
            'D2' AS pattern_family,
            d2_tier AS pattern_type,
            buyer_key, buyer_name, supplier_key, supplier_name,
            supplier_is_natural_person, group_bucket AS detail_bucket,
            repeat_cig_count AS cig_count, distinct_gara_count AS metric_count,
            consecutive_cig_count, is_consecutive_flagged AS is_flagged,
            cumulative_value AS total_value, NULL::DOUBLE AS spend_share,
            to_json(cigs)::VARCHAR AS cigs_json,
            to_json(consecutive_cigs)::VARCHAR AS flagged_cigs_json
        FROM gold_d2_pairs
        UNION ALL
        SELECT
            'D3' AS pattern_family,
            'D3_CONCENTRATION' AS pattern_type,
            buyer_key, buyer_name, supplier_key, supplier_name,
            supplier_is_natural_person, 'DIRECT_STANDALONE' AS detail_bucket,
            pair_award_count AS cig_count, buyer_award_count AS metric_count,
            NULL::INTEGER AS consecutive_cig_count, TRUE AS is_flagged,
            pair_spend AS total_value, spend_share,
            to_json(cigs)::VARCHAR AS cigs_json,
            to_json(cigs)::VARCHAR AS flagged_cigs_json
        FROM gold_d3_concentration
        WHERE is_d3_flagged = TRUE
        """,
    ),
    (
        "tender_winners",
        """
        SELECT cig, id_aggiudicazione, supplier_key, supplier_cf_class,
               is_natural_person, supplier_name, ruolo, tipo_soggetto
        FROM winners
        ORDER BY cig, id_aggiudicazione, supplier_key
        """,
    ),
    (
        "tender_variants",
        """
        SELECT cig, id_aggiudicazione, variant_key, cod_motivo_variante,
               motivo_variante, data_approvazione_variante, data_atto_aggiuntivo
        FROM variants
        ORDER BY cig, id_aggiudicazione, variant_key
        """,
    ),
)

# Prisma migrations (`prisma/migrations/`) are the single source of truth for the Postgres
# schema. The seeder never creates or alters tables: it asserts that the migrated tables carry
# every column it is about to COPY, and fails with an actionable message otherwise.
METADATA_ARTIFACTS_COLUMNS: tuple[str, ...] = ("artifact_key", "payload_json", "updated_at")
MIGRATION_HINT = "Run `npx prisma migrate deploy` (with DIRECT_URL set) before seeding."


# Query parameters understood by Prisma but rejected by libpq / psycopg
_PRISMA_ONLY_URL_PARAMS = frozenset(
    {"schema", "pgbouncer", "connection_limit", "pool_timeout", "socket_timeout",
     "statement_cache_size", "sslaccept"}
)


def to_libpq_url(url: str) -> str:
    """Drop Prisma-only query parameters (mapping `schema=` to a libpq search_path option)."""
    parts = urlsplit(url)
    kept: list[tuple[str, str]] = []
    schema: str | None = None
    for key, value in parse_qsl(parts.query, keep_blank_values=True):
        if key == "schema":
            schema = value
        elif key not in _PRISMA_ONLY_URL_PARAMS:
            kept.append((key, value))
    if schema and schema != "public" and not any(k == "options" for k, _ in kept):
        kept.append(("options", f"-csearch_path={schema}"))
    return urlunsplit(parts._replace(query=urlencode(kept)))


def build_snapshot_binding(manifest: dict[str, Any], rule_summary: dict[str, Any]) -> dict[str, str]:
    """Stable identifiers that review dispositions are bound to (see prisma ReviewEvent)."""
    months = manifest.get("months_loaded") or []
    region = str(manifest.get("region", "")).replace("SEZIONE REGIONALE ", "").strip().lower() or "region"
    span = f"{months[0]}..{months[-1]}" if months else "unknown"
    snapshot_id = f"{region}-{span}@{manifest.get('built_utc', 'unknown')}"
    rule_version = (
        f"rules-v{rule_summary.get('schema_version', 'unknown')}@{rule_summary.get('evaluated_utc', 'unknown')}"
    )
    return {"snapshot_id": snapshot_id, "rule_version": rule_version}


def assert_postgres_schema(cur: Any, expected: dict[str, list[str]]) -> None:
    """Fail unless every target table exists with (at least) the columns the seed will COPY."""
    cur.execute(
        """
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = current_schema()
        """
    )
    present: dict[str, set[str]] = {}
    for table_name, column_name in cur.fetchall():
        present.setdefault(table_name, set()).add(column_name)

    problems: list[str] = []
    for table, columns in expected.items():
        if table not in present:
            problems.append(f"missing table {table}")
            continue
        missing = [c for c in columns if c not in present[table]]
        if missing:
            problems.append(f"{table} missing columns {missing}")
    if problems:
        raise RuntimeError("Postgres schema drift: " + "; ".join(problems) + ". " + MIGRATION_HINT)


def verify_pre_seed_pii_gate(con: duckdb.DuckDBPyConnection) -> None:
    """Hard pre-seed security gate: abort seeding if ANY PII leak exists in the DuckDB."""
    manifest_raw = con.execute("SELECT manifest_json FROM snapshot_manifest").fetchone()[0]
    manifest = json.loads(manifest_raw)
    salt_src = manifest.get("pii_masking", {}).get("salt_source", "")
    if salt_src.startswith("ephemeral"):
        raise RuntimeError(f"Refusing to seed snapshot built with ephemeral salt ({salt_src})")

    for tbl in ("winners", "participants"):
        unmasked_di = con.execute(
            f"SELECT COUNT(*) FROM {tbl} WHERE is_natural_person = FALSE AND UPPER(tipo_soggetto) = 'DITTA INDIVIDUALE'"
        ).fetchone()[0]
        if unmasked_di > 0:
            raise RuntimeError(f"Pre-seed PII gate failed: {unmasked_di} unmasked DITTA INDIVIDUALE in {tbl}")

    for tbl, col in (
        ("tenders", "buyer_key"),
        ("tenders", "oggetto_lotto"),
        ("tenders", "oggetto_gara"),
        ("winners", "supplier_key"),
        ("winners", "supplier_name"),
        ("variants", "motivo_variante"),
    ):
        is_key = col.endswith("_key")
        for (val,) in con.execute(f"SELECT DISTINCT {col} FROM {tbl} WHERE {col} IS NOT NULL AND {col} <> ''").fetchall():
            if contains_embedded_personal_cf(val, strict_key_mode=is_key):
                raise RuntimeError(f"Pre-seed PII gate failed: embedded CF in {tbl}.{col}")
            if col.endswith("_name") and is_title_prefixed_entity_name(val):
                raise RuntimeError(f"Pre-seed PII gate failed: title-prefixed entity in {tbl}.{col}")
            if col in ("oggetto_lotto", "oggetto_gara", "motivo_variante") and has_freetext_title_leak(val):
                raise RuntimeError(f"Pre-seed PII gate failed: title+name leak in {tbl}.{col}")


def export_seed_bundle(
    silver_db: Path,
    out_dir: Path,
    manifest_json: Path,
    rule_summary_json: Path,
    lineage_json: Path | None = None,
) -> dict[str, int]:
    """Export PII-verified CSV + metadata JSON seed bundle (for dry-run inspection or COPY)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(silver_db), read_only=True)
    verify_pre_seed_pii_gate(con)

    counts: dict[str, int] = {}
    for tbl_name, query in SEED_TABLE_SPECS:
        cur = con.execute(query)
        cols = [d[0] for d in cur.description]
        rows = cur.fetchall()
        csv_path = out_dir / f"{tbl_name}.csv"
        with csv_path.open("w", encoding="utf-8", newline="") as fh:
            writer = csv.writer(fh)
            writer.writerow(cols)
            writer.writerows(rows)
        counts[tbl_name] = len(rows)

    con.close()

    manifest_payload = json.loads(manifest_json.read_text(encoding="utf-8"))
    rule_summary_payload = json.loads(rule_summary_json.read_text(encoding="utf-8"))
    artifacts = {
        "snapshot_manifest": manifest_payload,
        "rule_summary": rule_summary_payload,
        "snapshot_binding": build_snapshot_binding(manifest_payload, rule_summary_payload),
    }
    if lineage_json is not None and lineage_json.exists():
        artifacts["lineage_summary"] = json.loads(lineage_json.read_text(encoding="utf-8"))

    (out_dir / "metadata_artifacts.json").write_text(
        json.dumps(artifacts, indent=2) + "\n", encoding="utf-8"
    )
    counts["metadata_artifacts"] = len(artifacts)
    return counts


def seed_postgres(
    silver_db: Path,
    database_url: str,
    manifest_json: Path,
    rule_summary_json: Path,
    lineage_json: Path | None = None,
) -> dict[str, int]:
    """Idempotently seed curated Lombardia tables into Postgres/Neon via COPY FROM STDIN."""
    try:
        import psycopg
    except ImportError as exc:
        raise RuntimeError(
            "psycopg is required for live Postgres seeding: install with `pip install 'psycopg[binary]'`"
        ) from exc

    duck = duckdb.connect(str(silver_db), read_only=True)
    verify_pre_seed_pii_gate(duck)

    # Materialize every seed query first so the schema assertion knows the exact COPY columns
    seed_rows: list[tuple[str, list[str], list[tuple[Any, ...]]]] = []
    for tbl_name, query in SEED_TABLE_SPECS:
        res = duck.execute(query)
        seed_rows.append((tbl_name, [d[0] for d in res.description], res.fetchall()))
    expected_schema = {tbl: cols for tbl, cols, _ in seed_rows}
    expected_schema["metadata_artifacts"] = list(METADATA_ARTIFACTS_COLUMNS)

    manifest_payload = json.loads(manifest_json.read_text(encoding="utf-8"))
    rule_summary_payload = json.loads(rule_summary_json.read_text(encoding="utf-8"))

    counts: dict[str, int] = {}
    with psycopg.connect(to_libpq_url(database_url), autocommit=False) as pg:
        with pg.cursor() as cur:
            assert_postgres_schema(cur, expected_schema)

            # Truncate ONLY analytic tables; never touch review_cases / review_events
            for tbl_name, _ in reversed(SEED_TABLE_SPECS):
                cur.execute(f"TRUNCATE TABLE {tbl_name} RESTART IDENTITY")

            for tbl_name, cols, rows in seed_rows:
                buf = io.StringIO()
                writer = csv.writer(buf)
                null_sentinel = "__APPALTI_NULL__"
                for row in rows:
                    writer.writerow([null_sentinel if v is None else v for v in row])
                buf.seek(0)
                col_list = ", ".join(cols)
                with cur.copy(
                    f"COPY {tbl_name} ({col_list}) FROM STDIN WITH (FORMAT CSV, NULL '{null_sentinel}')"
                ) as copy:
                    copy.write(buf.getvalue())
                counts[tbl_name] = len(rows)

            artifacts: list[tuple[str, Any]] = [
                ("snapshot_manifest", manifest_payload),
                ("rule_summary", rule_summary_payload),
                ("snapshot_binding", build_snapshot_binding(manifest_payload, rule_summary_payload)),
            ]
            if lineage_json is not None and lineage_json.exists():
                artifacts.append(("lineage_summary", json.loads(lineage_json.read_text(encoding="utf-8"))))

            for key, payload in artifacts:
                cur.execute(
                    """
                    INSERT INTO metadata_artifacts (artifact_key, payload_json, updated_at)
                    VALUES (%s, %s::jsonb, NOW())
                    ON CONFLICT (artifact_key)
                    DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at = NOW()
                    """,
                    (key, json.dumps(payload)),
                )
            counts["metadata_artifacts"] = len(artifacts)
        pg.commit()

    duck.close()
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed curated masked Lombardia tables into Postgres or export dry-run bundle")
    parser.add_argument("--silver-db", type=Path, required=True)
    parser.add_argument("--manifest-json", type=Path, required=True)
    parser.add_argument("--rule-summary-json", type=Path, required=True)
    parser.add_argument("--lineage-json", type=Path, default=None)
    parser.add_argument("--dry-run-dir", type=Path, default=None, help="Export verified CSV/JSON seed bundle instead of connecting to Postgres")
    parser.add_argument("--database-url", default=None, help="Postgres/Neon URL (or set DATABASE_URL env)")
    args = parser.parse_args()

    if args.dry_run_dir is not None:
        counts = export_seed_bundle(
            silver_db=args.silver_db,
            out_dir=args.dry_run_dir,
            manifest_json=args.manifest_json,
            rule_summary_json=args.rule_summary_json,
            lineage_json=args.lineage_json,
        )
        print(f"Dry-run seed bundle exported to {args.dry_run_dir}: {counts}")
        return

    # Prefer the direct (non-pooled) owner connection: COPY + TRUNCATE are migration-class work
    db_url = (
        args.database_url
        or os.environ.get("DIRECT_URL", "").strip()
        or os.environ.get("DATABASE_URL", "").strip()
    )
    if not db_url:
        raise RuntimeError("Provide --database-url, set DIRECT_URL / DATABASE_URL, or pass --dry-run-dir")
    counts = seed_postgres(
        silver_db=args.silver_db,
        database_url=db_url,
        manifest_json=args.manifest_json,
        rule_summary_json=args.rule_summary_json,
        lineage_json=args.lineage_json,
    )
    print(f"Seeded Postgres successfully: {counts}")


if __name__ == "__main__":
    main()
