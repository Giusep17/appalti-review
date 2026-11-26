"""M3 Idempotent Offline Postgres / Neon Seeder (and PII-Verified Dry-Run Exporter).

Seeds ONLY curated, PII-masked Lombardia tables into Postgres (Neon), never touching
the transactional analyst writeback tables (`review_cases`, `review_events`). Runs an
automated pre-seed zero-PII gate before writing any export or opening any DB connection.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
from pathlib import Path
from typing import Any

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

POSTGRES_ANALYTIC_DDL = """
CREATE TABLE IF NOT EXISTS triage_tenders (
    cig TEXT PRIMARY KEY,
    source_month TEXT NOT NULL,
    proc_bucket TEXT NOT NULL,
    tipo_scelta_contraente TEXT NOT NULL,
    oggetto_principale_contratto TEXT NOT NULL,
    oggetto_lotto TEXT NOT NULL,
    cod_cpv TEXT NOT NULL,
    cpv_division TEXT NOT NULL,
    cpv_group TEXT NOT NULL,
    importo_complessivo_gara DOUBLE PRECISION,
    importo_lotto DOUBLE PRECISION,
    importo_aggiudicazione DOUBLE PRECISION,
    effective_value DOUBLE PRECISION NOT NULL,
    data_pubblicazione DATE,
    data_scadenza_offerta DATE,
    window_days INTEGER,
    data_aggiudicazione_definitiva DATE,
    buyer_key TEXT NOT NULL,
    buyer_name TEXT NOT NULL,
    winner_count INTEGER,
    primary_supplier_key TEXT,
    primary_supplier_name TEXT,
    has_natural_person_winner BOOLEAN NOT NULL,
    is_pnrr_pnc BOOLEAN NOT NULL,
    cup_count INTEGER NOT NULL,
    has_single_offer_attr BOOLEAN NOT NULL,
    c1_provenance_badge TEXT NOT NULL,
    c1_structural_tag TEXT NOT NULL,
    has_false_single_bid_conflict BOOLEAN NOT NULL,
    is_near_cap_attr BOOLEAN NOT NULL,
    d2_rotation_status TEXT NOT NULL,
    has_repeat_supplier_attr BOOLEAN NOT NULL,
    c3_below_30d_tier TEXT NOT NULL,
    variant_count INTEGER NOT NULL,
    cig_flag_count INTEGER NOT NULL,
    pair_buyer_flag_count INTEGER NOT NULL,
    secondary_flag_count INTEGER NOT NULL,
    c1_cooccurrence_count INTEGER NOT NULL,
    total_triage_signals INTEGER NOT NULL,
    ui_rule_ids_json JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS flag_events (
    cig TEXT NOT NULL,
    rule_id TEXT NOT NULL,
    rule_scope TEXT NOT NULL,
    ui_role TEXT NOT NULL,
    show_in_ui BOOLEAN NOT NULL,
    statutory_ref TEXT NOT NULL,
    evidence_json JSONB NOT NULL,
    benign_explanation TEXT NOT NULL,
    PRIMARY KEY (cig, rule_id)
);

CREATE TABLE IF NOT EXISTS buyer_d1_patterns (
    buyer_key TEXT PRIMARY KEY,
    buyer_name TEXT NOT NULL,
    standalone_awards INTEGER NOT NULL,
    near_cap_90_count INTEGER NOT NULL,
    near_cap_95_count INTEGER NOT NULL,
    over_cap_count INTEGER NOT NULL,
    total_standalone_value DOUBLE PRECISION NOT NULL,
    near_cap_value DOUBLE PRECISION NOT NULL,
    near_cap_share DOUBLE PRECISION NOT NULL,
    ratio_vs_regional_base DOUBLE PRECISION,
    is_buyer_bunching_flagged BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS buyer_supplier_patterns (
    pattern_family TEXT NOT NULL,
    pattern_type TEXT NOT NULL,
    buyer_key TEXT NOT NULL,
    buyer_name TEXT NOT NULL,
    supplier_key TEXT NOT NULL,
    supplier_name TEXT NOT NULL,
    supplier_is_natural_person BOOLEAN NOT NULL,
    detail_bucket TEXT NOT NULL,
    cig_count INTEGER NOT NULL,
    metric_count INTEGER NOT NULL,
    consecutive_cig_count INTEGER,
    is_flagged BOOLEAN NOT NULL,
    total_value DOUBLE PRECISION NOT NULL,
    spend_share DOUBLE PRECISION,
    cigs_json JSONB NOT NULL,
    flagged_cigs_json JSONB NOT NULL,
    PRIMARY KEY (pattern_family, pattern_type, buyer_key, supplier_key, detail_bucket)
);

CREATE TABLE IF NOT EXISTS tender_winners (
    id SERIAL PRIMARY KEY,
    cig TEXT NOT NULL,
    id_aggiudicazione TEXT NOT NULL,
    supplier_key TEXT NOT NULL,
    supplier_cf_class TEXT NOT NULL,
    is_natural_person BOOLEAN NOT NULL,
    supplier_name TEXT NOT NULL,
    ruolo TEXT NOT NULL,
    tipo_soggetto TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tender_variants (
    id SERIAL PRIMARY KEY,
    cig TEXT NOT NULL,
    id_aggiudicazione TEXT NOT NULL,
    variant_key TEXT NOT NULL,
    cod_motivo_variante TEXT NOT NULL,
    motivo_variante TEXT NOT NULL,
    data_approvazione_variante DATE,
    data_atto_aggiuntivo DATE
);

CREATE TABLE IF NOT EXISTS metadata_artifacts (
    artifact_key TEXT PRIMARY KEY,
    payload_json JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_triage_queue_rank
    ON triage_tenders (total_triage_signals DESC, secondary_flag_count DESC, effective_value DESC, cig ASC);
CREATE INDEX IF NOT EXISTS idx_triage_bucket ON triage_tenders (proc_bucket);
CREATE INDEX IF NOT EXISTS idx_triage_buyer ON triage_tenders (buyer_key);
CREATE INDEX IF NOT EXISTS idx_flag_events_rule ON flag_events (rule_id);
CREATE INDEX IF NOT EXISTS idx_winners_cig ON tender_winners (cig);
CREATE INDEX IF NOT EXISTS idx_variants_cig ON tender_variants (cig);
"""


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

    artifacts = {
        "snapshot_manifest": json.loads(manifest_json.read_text(encoding="utf-8")),
        "rule_summary": json.loads(rule_summary_json.read_text(encoding="utf-8")),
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

    counts: dict[str, int] = {}
    with psycopg.connect(database_url, autocommit=False) as pg:
        with pg.cursor() as cur:
            cur.execute(POSTGRES_ANALYTIC_DDL)

            # Truncate ONLY analytic tables; never touch review_cases / review_events
            for tbl_name, _ in reversed(SEED_TABLE_SPECS):
                cur.execute(f"TRUNCATE TABLE {tbl_name} RESTART IDENTITY")

            for tbl_name, query in SEED_TABLE_SPECS:
                res = duck.execute(query)
                cols = [d[0] for d in res.description]
                rows = res.fetchall()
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
                ("snapshot_manifest", json.loads(manifest_json.read_text(encoding="utf-8"))),
                ("rule_summary", json.loads(rule_summary_json.read_text(encoding="utf-8"))),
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

    db_url = args.database_url or os.environ.get("DATABASE_URL", "").strip()
    if not db_url:
        raise RuntimeError("Provide --database-url, set DATABASE_URL, or pass --dry-run-dir")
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
