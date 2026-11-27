"""Export a balanced precision-verification starter sheet (gitignored, local use only).

Draws the top-ranked queue CIGs for each primary indicator (C3, D1, D2-SPLIT, D2-ROTATION, D3)
from a rule-evaluated snapshot, one CIG per buyer within each indicator, excluding tenders
won by pseudonymised natural persons (mirroring the public view). The analyst then checks
each case against the buyer's Albo Pretorio / Amministrazione Trasparente and fills
`verified_source_url`, `verdict` (TRUE_POSITIVE | BENIGN_EXPLAINED | DATA_ERROR | INCONCLUSIVE)
and `notes`, which turns fire rates into measured precision.
"""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

import duckdb

SAMPLE_PLAN: tuple[tuple[str, str], ...] = (
    ("C3", "C3_SHORT_WINDOW_OPEN_RESTRICTED"),
    ("D1", "D1_BUYER_BUNCHING"),
    ("D2-SPLIT", "D2A_SPLIT_VERIFIED_CPV"),
    ("D2-ROTATION", "D2A_ROTATION_VERIFIED_CPV"),
    ("D3", "D3_BUYER_SUPPLIER_CONCENTRATION"),
)
COLUMNS: tuple[str, ...] = (
    "sample_id",
    "indicator",
    "rule_id",
    "cig",
    "buyer_key",
    "buyer_name",
    "primary_supplier_key",
    "primary_supplier_name",
    "proc_bucket",
    "tipo_scelta_contraente",
    "data_pubblicazione",
    "data_aggiudicazione_definitiva",
    "importo_lotto",
    "effective_value",
    "cod_cpv",
    "oggetto_lotto",
    "total_triage_signals",
    "ui_rule_ids",
    "evidence_json",
    "suggested_search",
    "verified_source_url",
    "verdict",
    "notes",
)

_CANDIDATES_SQL = """
    WITH ranked AS (
        SELECT
            q.*, f.evidence_json,
            ROW_NUMBER() OVER (
                PARTITION BY q.buyer_key
                ORDER BY q.total_triage_signals DESC, q.secondary_flag_count DESC,
                         q.effective_value DESC, q.cig ASC
            ) AS buyer_rank
        FROM gold_triage_queue q
        JOIN gold_flag_events f
          ON f.cig = q.cig AND f.rule_id = ? AND f.ui_role = 'PRIMARY_FLAG'
        WHERE q.has_natural_person_winner = FALSE
    )
    SELECT cig, buyer_key, buyer_name, primary_supplier_key, primary_supplier_name,
           proc_bucket, tipo_scelta_contraente, data_pubblicazione,
           data_aggiudicazione_definitiva, importo_lotto, effective_value, cod_cpv,
           oggetto_lotto, total_triage_signals, ui_rule_ids, evidence_json
    FROM ranked
    WHERE buyer_rank = 1
    ORDER BY total_triage_signals DESC, secondary_flag_count DESC, effective_value DESC, cig ASC
"""


def export_precision_sample(
    silver_db: Path, out_csv: Path, per_indicator: int = 6
) -> list[dict[str, str]]:
    """Write the balanced sample CSV and return its rows."""
    con = duckdb.connect(str(silver_db), read_only=True)
    rows: list[dict[str, str]] = []
    used: set[str] = set()
    for indicator, rule_id in SAMPLE_PLAN:
        taken = 0
        for c in con.execute(_CANDIDATES_SQL, [rule_id]).fetchall():
            if taken >= per_indicator:
                break
            if c[0] in used:
                continue
            used.add(c[0])
            taken += 1
            rows.append(
                {
                    "sample_id": f"{indicator}-{taken:02d}",
                    "indicator": indicator,
                    "rule_id": rule_id,
                    "cig": c[0],
                    "buyer_key": c[1],
                    "buyer_name": c[2],
                    "primary_supplier_key": c[3] or "",
                    "primary_supplier_name": c[4] or "",
                    "proc_bucket": c[5],
                    "tipo_scelta_contraente": c[6],
                    "data_pubblicazione": str(c[7] or ""),
                    "data_aggiudicazione_definitiva": str(c[8] or ""),
                    "importo_lotto": "" if c[9] is None else f"{c[9]:.2f}",
                    "effective_value": f"{c[10]:.2f}",
                    "cod_cpv": c[11],
                    "oggetto_lotto": (c[12] or "")[:200],
                    "total_triage_signals": str(c[13]),
                    "ui_rule_ids": "|".join(c[14] or []),
                    "evidence_json": json.dumps(json.loads(c[15]), separators=(",", ":")),
                    "suggested_search": (
                        f'"{c[0]}" albo pretorio OR amministrazione trasparente "{c[2]}"'
                    ),
                    "verified_source_url": "",
                    "verdict": "",
                    "notes": "",
                }
            )
    con.close()

    out_csv.parent.mkdir(parents=True, exist_ok=True)
    with out_csv.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(COLUMNS))
        writer.writeheader()
        writer.writerows(rows)
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description="Export balanced precision-verification sample")
    parser.add_argument("--silver-db", type=Path, required=True)
    parser.add_argument("--out-csv", type=Path, default=Path(".local/precision_sample.csv"))
    parser.add_argument("--per-indicator", type=int, default=6)
    args = parser.parse_args()
    rows = export_precision_sample(args.silver_db, args.out_csv, args.per_indicator)
    by_indicator: dict[str, int] = {}
    for r in rows:
        by_indicator[r["indicator"]] = by_indicator.get(r["indicator"], 0) + 1
    print(f"Wrote {len(rows)} cases to {args.out_csv}: {by_indicator}")


if __name__ == "__main__":
    main()
