"""M3 Deterministic Offline Red-Flag Rule Engine & Co-Occurrence Queue Builder.

Evaluates all procedure-partitioned integrity indicators (`D1` buyer pattern, `D2-A/B`,
`D3`, flipped consortium-aware `C1` attribute + `SINGLE_SOURCE`/`SOURCE_CONFLICT`,
`C2` offline-only hidden from UI, `C3` Open/Restricted only, `E1` variants count/motivo)
against a built PII-masked silver DuckDB snapshot, materializes gold tables inside the
snapshot DB, and emits a PII-free `rule_summary.json`.
"""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import duckdb

# Structural single-bid regexes (RED_FLAGS.md §4)
RE_PROJECT_FINANCE = (
    r"(FINANZA DI PROGETTO|PROJECT FINANC|ART\.?\s*193|ART\.?\s*183|PROMOTORE|PRELAZIONE)"
)
RE_SOLE_SOURCE = (
    r"(INFUNGIBIL|ESCLUSIV|UNICO OPERATORE|UNICO FORNITORE|PRIVATIVA"
    r"|ART\.?\s*76|ART\.?\s*63|PROPRIETARI|DIRITT[OI] DI ESCLUSIVA)"
)
RE_CONTINUITY = r"(PROROGA|RINNOVO|RIPETIZIONE|COMPLEMENTAR)"

# 2024-2025 EU thresholds (Reg. UE 2023/2495)
EU_THRESHOLD_LAVORI = 5_538_000.0
EU_THRESHOLD_ORD_SERV_FORN = 221_000.0
EU_THRESHOLD_SPEC_SERV_FORN = 443_000.0

# Art. 50 D.Lgs. 36/2023 direct-award caps
ART50_CAP_LAVORI = 150_000.0
ART50_CAP_SERV_FORN = 140_000.0
ART49_ROTATION_EXEMPT_THRESHOLD = 5_000.0


def evaluate_rules(silver_db: Path, out_summary_json: Path) -> dict[str, Any]:
    """Evaluate all M3 indicators on `silver_db`, write gold tables, return summary JSON."""
    silver_db = silver_db.expanduser().resolve()
    out_summary_json = out_summary_json.expanduser().resolve()
    out_summary_json.parent.mkdir(parents=True, exist_ok=True)

    con = duckdb.connect(str(silver_db))

    # Drop any previous gold tables for idempotent replay
    for tbl in (
        "gold_award_rollup",
        "gold_d1_cigs",
        "gold_buyer_d1_patterns",
        "gold_d2_sequence",
        "gold_d2_rotation_status",
        "gold_d2_consecutive_events",
        "gold_d2_pairs",
        "gold_d3_concentration",
        "gold_c1_offers",
        "gold_c2_exclusions",
        "gold_c3_procedures",
        "gold_c3_windows",
        "gold_e1_variants",
        "gold_flag_events",
        "gold_triage_queue",
        "gold_rule_summary",
    ):
        con.execute(f"DROP TABLE IF EXISTS {tbl}")

    # 0. Per-CIG award rollup (handling the rare multi-award CIGs cleanly)
    con.execute("""
        CREATE TABLE gold_award_rollup AS
        SELECT
            cig,
            COUNT(*) AS award_row_count,
            MIN(data_aggiudicazione_definitiva) AS data_aggiudicazione_definitiva,
            MAX(importo_aggiudicazione) AS importo_aggiudicazione,
            MAX(ribasso_aggiudicazione) AS ribasso_aggiudicazione,
            MAX(num_imprese_offerenti) AS n_off,
            MAX(numero_offerte_ammesse) AS n_amm,
            MAX(numero_offerte_escluse) AS n_esc,
            MAX(num_imprese_invitate) AS n_inv,
            MAX(CASE WHEN flag_proc_accelerata = '1' THEN 1 ELSE 0 END) = 1 AS is_proc_accelerata,
            ANY_VALUE(criterio_aggiudicazione) AS criterio_aggiudicazione
        FROM awards
        GROUP BY cig
    """)

    # 1. D1 — Threshold Bunching (Art. 50, DIRECT_STANDALONE) + Buyer-Level Pattern
    con.execute(f"""
        CREATE TABLE gold_d1_cigs AS
        SELECT
            cig,
            buyer_key,
            buyer_name,
            oggetto_principale_contratto AS obj_contr,
            importo_lotto,
            CASE WHEN oggetto_principale_contratto = 'LAVORI'
                 THEN {ART50_CAP_LAVORI} ELSE {ART50_CAP_SERV_FORN} END AS art50_cap,
            CASE
                WHEN importo_lotto IS NOT NULL
                 AND importo_lotto >= (CASE WHEN oggetto_principale_contratto = 'LAVORI'
                                            THEN {ART50_CAP_LAVORI} ELSE {ART50_CAP_SERV_FORN} END) * 0.90
                 AND importo_lotto <  (CASE WHEN oggetto_principale_contratto = 'LAVORI'
                                            THEN {ART50_CAP_LAVORI} ELSE {ART50_CAP_SERV_FORN} END)
                THEN TRUE ELSE FALSE
            END AS is_near_cap_90,
            CASE
                WHEN importo_lotto IS NOT NULL
                 AND importo_lotto >= (CASE WHEN oggetto_principale_contratto = 'LAVORI'
                                            THEN {ART50_CAP_LAVORI} ELSE {ART50_CAP_SERV_FORN} END) * 0.95
                 AND importo_lotto <  (CASE WHEN oggetto_principale_contratto = 'LAVORI'
                                            THEN {ART50_CAP_LAVORI} ELSE {ART50_CAP_SERV_FORN} END)
                THEN TRUE ELSE FALSE
            END AS is_near_cap_95,
            CASE
                WHEN importo_lotto IS NOT NULL
                 AND importo_lotto >= (CASE WHEN oggetto_principale_contratto = 'LAVORI'
                                            THEN {ART50_CAP_LAVORI} ELSE {ART50_CAP_SERV_FORN} END)
                THEN TRUE ELSE FALSE
            END AS is_over_cap
        FROM tenders
        WHERE proc_bucket = 'DIRECT_STANDALONE'
    """)

    d1_totals = con.execute("""
        SELECT
            COUNT(*) AS total_ds,
            COUNT(*) FILTER (WHERE is_near_cap_90) AS nc_90,
            COUNT(*) FILTER (WHERE is_near_cap_95) AS nc_95,
            COUNT(*) FILTER (WHERE is_over_cap) AS over_cap
        FROM gold_d1_cigs
    """).fetchone()
    total_ds = int(d1_totals[0])
    nc_90 = int(d1_totals[1])
    regional_base_rate = (nc_90 / total_ds) if total_ds else 0.0
    buyer_share_threshold = max(0.10, 3.0 * regional_base_rate)

    con.execute(f"""
        CREATE TABLE gold_buyer_d1_patterns AS
        SELECT
            buyer_key,
            MIN(buyer_name) AS buyer_name,
            COUNT(*) AS standalone_awards,
            COUNT(*) FILTER (WHERE is_near_cap_90) AS near_cap_90_count,
            COUNT(*) FILTER (WHERE is_near_cap_95) AS near_cap_95_count,
            COUNT(*) FILTER (WHERE is_over_cap) AS over_cap_count,
            ROUND(COALESCE(SUM(importo_lotto), 0), 2) AS total_standalone_value,
            ROUND(COALESCE(SUM(importo_lotto) FILTER (WHERE is_near_cap_90), 0), 2) AS near_cap_value,
            ROUND(1.0 * COUNT(*) FILTER (WHERE is_near_cap_90) / COUNT(*), 6) AS near_cap_share,
            ROUND(
                (1.0 * COUNT(*) FILTER (WHERE is_near_cap_90) / COUNT(*))
                / NULLIF({regional_base_rate}, 0),
                2
            ) AS ratio_vs_regional_base,
            CASE
                WHEN COUNT(*) >= 3
                 AND COUNT(*) FILTER (WHERE is_near_cap_90) >= 2
                 AND (1.0 * COUNT(*) FILTER (WHERE is_near_cap_90) / COUNT(*)) >= {buyer_share_threshold}
                THEN TRUE ELSE FALSE
            END AS is_buyer_bunching_flagged
        FROM gold_d1_cigs
        WHERE buyer_key <> ''
        GROUP BY buyer_key
    """)

    # 2. D2-A / D2-B — Art. 49 Rotation (CONSECUTIVE direct awards, distinct numero_gara)
    #    - Order ALL DIRECT_STANDALONE awards (including < EUR 5,000!) chronologically by
    #      (buyer_key, category, gara_id), because Art. 49 c.6 exempts the small award itself,
    #      NOT the >= EUR 5,000 award that follows it (and a sub-EUR 5k award to supplier Y
    #      intervenes in the sequence between X and X).
    #    - Apply `importo_lotto >= 5000` ONLY to the current award being evaluated.
    #    - First 2024 award in each (buyer_key, category) has no 2023 predecessor in snapshot
    #      and receives explicit status `NOT_EVALUABLE` (never shown as "clean").
    #    - D2-A (Verified CPV): 3-digit CPV group (`LEFT(cod_cpv, 3)`).
    #    - D2-B (CPV 99999999 / empty): `oggetto_principale_contratto`.
    con.execute("""
        CREATE TABLE gold_d2_sequence AS
        WITH all_ds AS (
            SELECT
                t.cig,
                COALESCE(NULLIF(t.numero_gara, ''), t.cig) AS gara_id,
                COALESCE(t.data_pubblicazione, a.data_aggiudicazione_definitiva) AS award_date,
                t.buyer_key,
                t.buyer_name,
                w.supplier_key,
                w.supplier_name,
                w.is_natural_person AS supplier_is_natural_person,
                t.oggetto_principale_contratto AS obj_contr,
                t.cod_cpv,
                LEFT(t.cod_cpv, 3) AS cpv_group,
                t.importo_lotto,
                CASE WHEN t.cod_cpv <> '' AND t.cod_cpv <> '99999999'
                     THEN 'D2A_VERIFIED_CPV' ELSE 'D2B_CPV_UNAVAILABLE' END AS d2_tier,
                CASE WHEN t.cod_cpv <> '' AND t.cod_cpv <> '99999999'
                     THEN LEFT(t.cod_cpv, 3) ELSE t.oggetto_principale_contratto END AS group_bucket
            FROM tenders t
            JOIN (
                SELECT DISTINCT cig, supplier_key, supplier_name, is_natural_person FROM winners
            ) w USING (cig)
            LEFT JOIN gold_award_rollup a USING (cig)
            WHERE t.proc_bucket = 'DIRECT_STANDALONE'
              AND t.buyer_key <> ''
              AND w.supplier_key <> ''
        ),
        gara_lvl AS (
            SELECT
                d2_tier,
                buyer_key,
                group_bucket,
                gara_id,
                MIN(award_date) AS gara_date,
                MIN(cig) AS min_cig,
                LIST(DISTINCT supplier_key ORDER BY supplier_key) AS suppliers
            FROM all_ds
            GROUP BY d2_tier, buyer_key, group_bucket, gara_id
        ),
        seq AS (
            SELECT
                *,
                LAG(gara_id) OVER (
                    PARTITION BY d2_tier, buyer_key, group_bucket
                    ORDER BY gara_date ASC, min_cig ASC, gara_id ASC
                ) AS prev_gara_id,
                LAG(min_cig) OVER (
                    PARTITION BY d2_tier, buyer_key, group_bucket
                    ORDER BY gara_date ASC, min_cig ASC, gara_id ASC
                ) AS prev_cig,
                LAG(gara_date) OVER (
                    PARTITION BY d2_tier, buyer_key, group_bucket
                    ORDER BY gara_date ASC, min_cig ASC, gara_id ASC
                ) AS prev_date,
                LAG(suppliers) OVER (
                    PARTITION BY d2_tier, buyer_key, group_bucket
                    ORDER BY gara_date ASC, min_cig ASC, gara_id ASC
                ) AS prev_suppliers
            FROM gara_lvl
        )
        SELECT
            b.d2_tier,
            b.buyer_key,
            b.buyer_name,
            b.supplier_key,
            b.supplier_name,
            b.supplier_is_natural_person,
            b.group_bucket,
            b.cig,
            b.gara_id,
            b.award_date AS current_date,
            b.importo_lotto,
            s.prev_cig,
            s.prev_gara_id,
            s.prev_date,
            DATEDIFF('day', s.prev_date, b.award_date) AS days_since_previous,
            (s.prev_suppliers IS NOT NULL) AS has_prior_2024_award,
            (s.prev_suppliers IS NOT NULL AND list_contains(s.prev_suppliers, b.supplier_key))
                AS is_same_as_previous
        FROM all_ds b
        JOIN seq s
          ON b.d2_tier = s.d2_tier
         AND b.buyer_key = s.buyer_key
         AND b.group_bucket = s.group_bucket
         AND b.gara_id = s.gara_id
    """)

    con.execute(f"""
        CREATE TABLE gold_d2_consecutive_events AS
        SELECT
            d2_tier,
            buyer_key,
            buyer_name,
            supplier_key,
            supplier_name,
            supplier_is_natural_person,
            group_bucket,
            cig,
            gara_id,
            current_date,
            importo_lotto,
            prev_cig,
            prev_gara_id,
            prev_date,
            days_since_previous
        FROM gold_d2_sequence
        WHERE importo_lotto >= {ART49_ROTATION_EXEMPT_THRESHOLD}
          AND is_same_as_previous = TRUE
    """)

    con.execute(f"""
        CREATE TABLE gold_d2_rotation_status AS
        WITH seq_cig AS (
            SELECT
                cig,
                ANY_VALUE(d2_tier) AS d2_tier,
                BOOL_OR(has_prior_2024_award) AS has_prior_2024_award,
                BOOL_OR(is_same_as_previous) AS is_same_as_previous
            FROM gold_d2_sequence
            GROUP BY cig
        )
        SELECT
            t.cig,
            CASE WHEN t.cod_cpv <> '' AND t.cod_cpv <> '99999999'
                 THEN 'D2A_VERIFIED_CPV' ELSE 'D2B_CPV_UNAVAILABLE' END AS d2_tier,
            t.importo_lotto,
            COALESCE(s.has_prior_2024_award, FALSE) AS has_prior_2024_award,
            CASE
                WHEN t.importo_lotto IS NULL OR t.importo_lotto < {ART49_ROTATION_EXEMPT_THRESHOLD}
                    THEN 'EXEMPT_LT_5K'
                WHEN s.cig IS NULL OR s.has_prior_2024_award = FALSE
                    THEN 'NOT_EVALUABLE'
                WHEN s.is_same_as_previous = TRUE
                    THEN 'CONSECUTIVE_FLAGGED'
                ELSE 'ROTATED_DIFFERENT_SUPPLIER'
            END AS d2_rotation_status
        FROM tenders t
        LEFT JOIN seq_cig s USING (cig)
        WHERE t.proc_bucket = 'DIRECT_STANDALONE'
    """)

    con.execute(f"""
        CREATE TABLE gold_d2_pairs AS
        WITH base AS (
            SELECT
                t.cig,
                COALESCE(NULLIF(t.numero_gara, ''), t.cig) AS gara_id,
                t.buyer_key,
                t.buyer_name,
                w.supplier_key,
                w.supplier_name,
                w.is_natural_person AS supplier_is_natural_person,
                t.importo_lotto,
                CASE WHEN t.cod_cpv <> '' AND t.cod_cpv <> '99999999'
                     THEN 'D2A_VERIFIED_CPV' ELSE 'D2B_CPV_UNAVAILABLE' END AS d2_tier,
                CASE WHEN t.cod_cpv <> '' AND t.cod_cpv <> '99999999'
                     THEN LEFT(t.cod_cpv, 3) ELSE t.oggetto_principale_contratto END AS group_bucket
            FROM tenders t
            JOIN (
                SELECT DISTINCT cig, supplier_key, supplier_name, is_natural_person FROM winners
            ) w USING (cig)
            WHERE t.proc_bucket = 'DIRECT_STANDALONE'
              AND t.buyer_key <> ''
              AND w.supplier_key <> ''
        ),
        repeat_agg AS (
            SELECT
                d2_tier,
                buyer_key,
                MIN(buyer_name) AS buyer_name,
                supplier_key,
                MIN(supplier_name) AS supplier_name,
                BOOL_OR(supplier_is_natural_person) AS supplier_is_natural_person,
                group_bucket,
                COUNT(DISTINCT cig) FILTER (WHERE importo_lotto >= {ART49_ROTATION_EXEMPT_THRESHOLD}) AS repeat_cig_count,
                COUNT(DISTINCT gara_id) FILTER (WHERE importo_lotto >= {ART49_ROTATION_EXEMPT_THRESHOLD}) AS distinct_gara_count,
                COUNT(DISTINCT gara_id) AS all_awards_gara_count,
                ROUND(COALESCE(SUM(importo_lotto) FILTER (WHERE importo_lotto >= {ART49_ROTATION_EXEMPT_THRESHOLD}), 0), 2) AS cumulative_value,
                COALESCE(LIST(DISTINCT cig ORDER BY cig) FILTER (WHERE importo_lotto >= {ART49_ROTATION_EXEMPT_THRESHOLD}), []) AS cigs
            FROM base
            GROUP BY d2_tier, buyer_key, supplier_key, group_bucket
            HAVING COUNT(DISTINCT gara_id) >= 2
        ),
        consec_agg AS (
            SELECT
                d2_tier,
                buyer_key,
                supplier_key,
                group_bucket,
                COUNT(DISTINCT cig) AS consecutive_cig_count,
                LIST(DISTINCT cig ORDER BY cig) AS consecutive_cigs
            FROM gold_d2_consecutive_events
            GROUP BY d2_tier, buyer_key, supplier_key, group_bucket
        )
        SELECT
            r.d2_tier,
            r.buyer_key,
            r.buyer_name,
            r.supplier_key,
            r.supplier_name,
            r.supplier_is_natural_person,
            r.group_bucket,
            CASE WHEN r.repeat_cig_count > 0 THEN r.repeat_cig_count ELSE COALESCE(c.consecutive_cig_count, 0) END
                AS repeat_cig_count,
            CASE WHEN r.distinct_gara_count >= 2 THEN r.distinct_gara_count ELSE r.all_awards_gara_count END
                AS distinct_gara_count,
            COALESCE(c.consecutive_cig_count, 0) AS consecutive_cig_count,
            CASE WHEN COALESCE(c.consecutive_cig_count, 0) >= 1 THEN TRUE ELSE FALSE END
                AS is_consecutive_flagged,
            r.cumulative_value,
            r.cigs,
            COALESCE(c.consecutive_cigs, []) AS consecutive_cigs
        FROM repeat_agg r
        LEFT JOIN consec_agg c
          ON r.d2_tier = c.d2_tier
         AND r.buyer_key = c.buyer_key
         AND r.supplier_key = c.supplier_key
         AND r.group_bucket = c.group_bucket
        WHERE r.distinct_gara_count >= 2 OR COALESCE(c.consecutive_cig_count, 0) >= 1
    """)

    # 3. D3 — Buyer-Supplier Concentration Share (DIRECT_STANDALONE, importo_lotto > 0)
    con.execute("""
        CREATE TABLE gold_d3_concentration AS
        WITH win_dedup AS (
            SELECT DISTINCT cig, supplier_key, supplier_name, is_natural_person FROM winners
        ),
        win_cnt AS (
            SELECT cig, COUNT(DISTINCT supplier_key) AS n_win FROM win_dedup GROUP BY cig
        ),
        buyer_tot AS (
            SELECT
                t.buyer_key,
                MIN(t.buyer_name) AS buyer_name,
                COUNT(DISTINCT t.cig) AS buyer_award_count,
                SUM(t.importo_lotto) AS buyer_total_spend
            FROM tenders t
            SEMI JOIN win_dedup w USING (cig)
            WHERE t.proc_bucket = 'DIRECT_STANDALONE'
              AND t.importo_lotto > 0
              AND t.buyer_key <> ''
            GROUP BY t.buyer_key
        ),
        pair_tot AS (
            SELECT
                t.buyer_key,
                w.supplier_key,
                MIN(w.supplier_name) AS supplier_name,
                BOOL_OR(w.is_natural_person) AS supplier_is_natural_person,
                COUNT(DISTINCT t.cig) AS pair_award_count,
                SUM(t.importo_lotto / wc.n_win) AS pair_spend,
                LIST(DISTINCT t.cig ORDER BY t.cig) AS cigs
            FROM tenders t
            JOIN win_dedup w USING (cig)
            JOIN win_cnt wc USING (cig)
            WHERE t.proc_bucket = 'DIRECT_STANDALONE'
              AND t.importo_lotto > 0
              AND t.buyer_key <> ''
              AND w.supplier_key <> ''
            GROUP BY t.buyer_key, w.supplier_key
        )
        SELECT
            b.buyer_key,
            b.buyer_name,
            b.buyer_award_count,
            ROUND(b.buyer_total_spend, 2) AS buyer_total_spend,
            p.supplier_key,
            p.supplier_name,
            p.supplier_is_natural_person,
            p.pair_award_count,
            ROUND(p.pair_spend, 2) AS pair_spend,
            ROUND(p.pair_spend / NULLIF(b.buyer_total_spend, 0), 6) AS spend_share,
            ROUND(1.0 * p.pair_award_count / b.buyer_award_count, 6) AS count_share,
            p.cigs,
            CASE
                WHEN b.buyer_award_count >= 3
                 AND p.pair_award_count >= 2
                 AND (p.pair_spend / NULLIF(b.buyer_total_spend, 0)) >= 0.50
                 AND p.pair_spend >= 20000.0
                THEN TRUE ELSE FALSE
            END AS is_d3_flagged,
            CASE
                WHEN b.buyer_award_count >= 5
                 AND p.pair_award_count >= 2
                 AND (p.pair_spend / NULLIF(b.buyer_total_spend, 0)) >= 0.50
                THEN TRUE ELSE FALSE
            END AS is_d3_strict_ge5
        FROM buyer_tot b
        JOIN pair_tot p USING (buyer_key)
    """)

    # 4. C1 — Flipped Single Offer Received (Base-Rate Attribute + Provenance/Conflict/Structural Badges)
    con.execute(f"""
        CREATE TABLE gold_c1_offers AS
        SELECT
            t.cig,
            t.tipo_scelta_contraente,
            a.n_off,
            a.n_amm,
            a.n_esc,
            p.part_cf_count,
            p.part_offer_count,
            p.part_secondary_member_count,
            -- Primary source of truth: consortium-aware part_offer_count = 1 (fallback: n_amm = 1 if part NULL)
            CASE
                WHEN p.part_offer_count = 1 THEN TRUE
                WHEN p.part_offer_count IS NULL AND a.n_amm = 1 THEN TRUE
                ELSE FALSE
            END AS c1_is_single_offer,
            -- Provenance / conflict badge
            CASE
                WHEN p.part_offer_count >= 2 AND a.n_off = 1 THEN 'SOURCE_CONFLICT_FALSE_SINGLE_BID'
                WHEN p.part_offer_count = 1 AND a.n_amm >= 2 THEN 'SOURCE_CONFLICT'
                WHEN p.part_offer_count >= 2 AND a.n_amm = 1 THEN 'SOURCE_CONFLICT'
                WHEN p.part_offer_count = 1 AND a.n_amm = 1 THEN 'CORROBORATED'
                WHEN p.part_offer_count = 1 AND a.n_amm = 0 THEN 'ZERO_ADMITTED_ANOMALY'
                WHEN p.part_offer_count = 1 AND a.n_amm IS NULL THEN 'SINGLE_SOURCE'
                WHEN p.part_offer_count IS NULL AND a.n_amm = 1 THEN 'SINGLE_SOURCE'
                WHEN p.part_offer_count >= 2 THEN 'MULTI_OFFER'
                WHEN a.n_amm >= 2 THEN 'MULTI_OFFER'
                ELSE 'MISSING'
            END AS c1_badge,
            -- Flag when weak 3rd signal n_off=1 was overruled by >=2 offers (demo dismissal workflow!)
            CASE WHEN p.part_offer_count >= 2 AND a.n_off = 1 THEN TRUE ELSE FALSE END
                AS prevented_false_single_bid,
            CASE WHEN p.part_offer_count >= 2 AND a.n_off = 1 AND a.n_amm >= 2 THEN TRUE ELSE FALSE END
                AS prevented_false_single_bid_corroborated,
            -- Structural single-bid annotation
            CASE
                WHEN REGEXP_MATCHES(UPPER(COALESCE(t.oggetto_lotto, '') || ' ' || COALESCE(t.oggetto_gara, '')),
                                    '{RE_PROJECT_FINANCE}')
                    THEN 'PROJECT_FINANCE_PROMOTER'
                WHEN REGEXP_MATCHES(UPPER(COALESCE(t.oggetto_lotto, '') || ' ' || COALESCE(t.oggetto_gara, '')),
                                    '{RE_SOLE_SOURCE}')
                    THEN 'SOLE_SOURCE_EXCLUSIVITY'
                WHEN t.tipo_scelta_contraente = 'PROCEDURA NEGOZIATA SENZA PREVIA PUBBLICAZIONE'
                 AND REGEXP_MATCHES(UPPER(COALESCE(t.oggetto_lotto, '') || ' ' || COALESCE(t.oggetto_gara, '')),
                                    '{RE_CONTINUITY}')
                    THEN 'CONTINUITY_EXTENSION'
                ELSE 'NONE'
            END AS structural_tag
        FROM tenders t
        JOIN gold_award_rollup a USING (cig)
        LEFT JOIN participant_summary p USING (cig)
        WHERE t.proc_bucket = 'COMPETITIVE'
    """)

    # 5. C2 — All-But-One Excluded (Offline-only, hidden from UI)
    con.execute("""
        CREATE TABLE gold_c2_exclusions AS
        SELECT
            t.cig,
            a.n_off,
            a.n_amm,
            a.n_esc,
            CASE WHEN a.n_esc >= 1 AND a.n_amm = 1 THEN TRUE ELSE FALSE END AS is_c2_flagged
        FROM tenders t
        JOIN gold_award_rollup a USING (cig)
        WHERE t.proc_bucket = 'COMPETITIVE'
    """)

    # 6. C3 — Short Bidding Window (PROCEDURA APERTA & PROCEDURA RISTRETTA ONLY)
    #    - Scored ONCE PER PROCEDURE keyed on (buyer_key, COALESCE(NULLIF(numero_gara, ''), cig))
    #      so multi-lot procedures (e.g. a 14-lot tender) put ONE item in the queue, not 14,
    #      and 5 numero_gara strings reused across distinct buyers never collide.
    #    - EU threshold evaluated on procedure total value: MAX(importo_complessivo_gara, importo_lotto)
    #      because lots aggregate toward EU thresholds (Art. 14 D.Lgs. 36/2023).
    #    - If a procedure has lots with different positive windows, use the shortest positive window
    #      and record the [min, max] range plus full `lot_cigs` list in `evidence_json`.
    #    - Tiered below-30-day reference (never "breach", because the statutory clock starts at
    #      transmission and `data_pubblicazione` can lag it):
    #        * STRONG   (< 15d): below even the reduced 15-day minimum
    #        * MODERATE (15-24d): lawful only with prior notice or urgency not visible in structured fields
    #        * WEAK     (25-29d): within plausible transmission-to-publication date lag
    con.execute(f"""
        CREATE TABLE gold_c3_procedures AS
        WITH or_lots AS (
            SELECT
                t.cig,
                t.buyer_key,
                COALESCE(NULLIF(t.numero_gara, ''), t.cig) AS proc_gara_id,
                t.tipo_scelta_contraente AS proc,
                t.oggetto_principale_contratto AS obj_contr,
                t.settore,
                t.importo_lotto,
                t.importo_complessivo_gara,
                COALESCE(a.importo_aggiudicazione, t.importo_lotto, 0.0) AS lot_effective_value,
                CASE
                    WHEN t.importo_complessivo_gara IS NULL AND t.importo_lotto IS NULL THEN NULL
                    ELSE GREATEST(
                        COALESCE(t.importo_complessivo_gara, 0.0),
                        COALESCE(t.importo_lotto, 0.0)
                    )
                END AS lot_eu_val,
                t.data_pubblicazione,
                t.data_scadenza_offerta,
                t.window_days,
                CASE
                    WHEN COALESCE(a.is_proc_accelerata, FALSE) = TRUE
                      OR UPPER(TRIM(COALESCE(t.motivo_urgenza, ''))) NOT IN ('', 'NON APPLICABILE')
                    THEN TRUE ELSE FALSE
                END AS has_valid_urgency_excuse
            FROM tenders t
            LEFT JOIN gold_award_rollup a USING (cig)
            WHERE t.tipo_scelta_contraente IN ('PROCEDURA APERTA', 'PROCEDURA RISTRETTA')
        ),
        lot_eu AS (
            SELECT
                *,
                CASE
                    WHEN (obj_contr = 'LAVORI' AND lot_eu_val >= {EU_THRESHOLD_LAVORI})
                      OR (obj_contr IN ('SERVIZI', 'FORNITURE')
                          AND settore = 'SETTORI ORDINARI'
                          AND lot_eu_val >= {EU_THRESHOLD_ORD_SERV_FORN})
                      OR (obj_contr IN ('SERVIZI', 'FORNITURE')
                          AND settore = 'SETTORI SPECIALI'
                          AND lot_eu_val >= {EU_THRESHOLD_SPEC_SERV_FORN})
                    THEN TRUE ELSE FALSE
                END AS is_lot_above_eu
            FROM or_lots
        ),
        rep_lot AS (
            SELECT
                buyer_key,
                proc_gara_id,
                cig AS representative_cig,
                ROW_NUMBER() OVER (
                    PARTITION BY buyer_key, proc_gara_id
                    ORDER BY
                        CASE WHEN window_days > 0 THEN 0 ELSE 1 END ASC,
                        COALESCE(window_days, 999999) ASC,
                        lot_effective_value DESC,
                        cig ASC
                ) AS rn
            FROM lot_eu
        ),
        proc_agg AS (
            SELECT
                l.buyer_key,
                l.proc_gara_id,
                r.representative_cig,
                ANY_VALUE(l.proc) AS proc,
                ANY_VALUE(l.obj_contr) AS obj_contr,
                ANY_VALUE(l.settore) AS settore,
                COUNT(*) AS lot_count,
                LIST(l.cig ORDER BY l.cig) AS lot_cigs,
                MAX(l.importo_complessivo_gara) AS importo_complessivo_gara,
                MAX(l.importo_lotto) AS max_importo_lotto,
                MAX(l.lot_eu_val) AS eu_threshold_value,
                BOOL_OR(l.is_lot_above_eu) AS is_above_eu,
                BOOL_OR(l.has_valid_urgency_excuse) AS has_valid_urgency_excuse,
                MIN(l.window_days) FILTER (WHERE l.window_days > 0) AS window_days_min,
                MAX(l.window_days) FILTER (WHERE l.window_days > 0) AS window_days_max,
                BOOL_OR(l.window_days <= 0) AS has_non_positive_lot,
                COUNT(*) FILTER (WHERE l.window_days > 0) AS positive_lot_count
            FROM lot_eu l
            JOIN rep_lot r
              ON l.buyer_key = r.buyer_key
             AND l.proc_gara_id = r.proc_gara_id
             AND r.rn = 1
            GROUP BY l.buyer_key, l.proc_gara_id, r.representative_cig
        ),
        deciles AS (
            SELECT
                proc,
                PERCENTILE_CONT(0.10) WITHIN GROUP (ORDER BY window_days_min) AS p10_days,
                PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY window_days_min) AS median_days,
                COUNT(*) AS positive_proc_count
            FROM proc_agg
            WHERE window_days_min > 0
            GROUP BY proc
        ),
        scored AS (
            SELECT
                p.*,
                d.p10_days,
                d.median_days,
                CASE WHEN p.window_days_min IS NULL AND p.has_non_positive_lot THEN TRUE ELSE FALSE END
                    AS is_date_anomaly,
                CASE
                    WHEN p.window_days_min IS NOT NULL AND p.window_days_max > p.window_days_min
                    THEN TRUE ELSE FALSE
                END AS has_mixed_lot_windows,
                CASE
                    WHEN p.window_days_min > 0
                     AND p.is_above_eu = TRUE
                     AND p.has_valid_urgency_excuse = FALSE
                     AND p.window_days_min < 15
                    THEN 'STRONG'
                    WHEN p.window_days_min > 0
                     AND p.is_above_eu = TRUE
                     AND p.has_valid_urgency_excuse = FALSE
                     AND p.window_days_min <= 24
                    THEN 'MODERATE'
                    WHEN p.window_days_min > 0
                     AND p.is_above_eu = TRUE
                     AND p.has_valid_urgency_excuse = FALSE
                     AND p.window_days_min <= 29
                    THEN 'WEAK'
                    ELSE 'NONE'
                END AS below_30d_tier,
                CASE
                    WHEN p.window_days_min > 0
                     AND d.p10_days IS NOT NULL
                     AND p.window_days_min <= d.p10_days
                    THEN TRUE ELSE FALSE
                END AS is_c3_decile
            FROM proc_agg p
            LEFT JOIN deciles d USING (proc)
        )
        SELECT
            *,
            (below_30d_tier <> 'NONE') AS is_c3_below_30d,
            (below_30d_tier = 'STRONG') AS is_c3_under_15d,
            (below_30d_tier IN ('STRONG', 'MODERATE') OR is_c3_decile) AS is_c3_primary,
            (below_30d_tier <> 'NONE' OR is_c3_decile) AS is_c3_flagged
        FROM scored
    """)

    # Per-lot view mapping each Open/Restricted CIG to its procedure-level C3 evaluation
    con.execute("""
        CREATE TABLE gold_c3_windows AS
        SELECT
            t.cig,
            t.buyer_key,
            COALESCE(NULLIF(t.numero_gara, ''), t.cig) AS proc_gara_id,
            p.representative_cig,
            (t.cig = p.representative_cig) AS is_representative_lot,
            p.proc,
            p.lot_count,
            p.lot_cigs,
            t.window_days AS lot_window_days,
            p.window_days_min,
            p.window_days_max,
            p.has_mixed_lot_windows,
            p.importo_complessivo_gara,
            t.importo_lotto,
            p.eu_threshold_value,
            p.is_above_eu,
            p.has_valid_urgency_excuse,
            p.p10_days,
            p.median_days,
            p.below_30d_tier,
            p.is_c3_below_30d,
            p.is_c3_under_15d,
            p.is_c3_decile,
            p.is_c3_primary,
            p.is_c3_flagged
        FROM tenders t
        JOIN gold_c3_procedures p
          ON t.buyer_key = p.buyer_key
         AND COALESCE(NULLIF(t.numero_gara, ''), t.cig) = p.proc_gara_id
        WHERE t.tipo_scelta_contraente IN ('PROCEDURA APERTA', 'PROCEDURA RISTRETTA')
    """)

    # 7. E1 — Post-Award Variants (Count + motivo_variante only; NO cost-overrun flag)
    con.execute("""
        CREATE TABLE gold_e1_variants AS
        SELECT
            cig,
            COUNT(*) AS variant_count,
            MIN(data_approvazione_variante) AS first_variant_date,
            MAX(data_approvazione_variante) AS last_variant_date,
            STRING_AGG(DISTINCT motivo_variante, ' | ') AS motivi_summary,
            CASE WHEN COUNT(*) >= 2 THEN TRUE ELSE FALSE END AS is_multi_variant
        FROM variants
        GROUP BY cig
    """)

    # 8. Unified `gold_flag_events` (1 row per (cig, rule_id))
    con.execute("""
        CREATE TABLE gold_flag_events (
            cig VARCHAR,
            rule_id VARCHAR,
            rule_scope VARCHAR,
            ui_role VARCHAR,
            show_in_ui BOOLEAN,
            statutory_ref VARCHAR,
            evidence_json VARCHAR,
            benign_explanation VARCHAR
        )
    """)

    # D1 buyer-level bunching events on near-cap CIGs of flagged buyers
    con.execute("""
        INSERT INTO gold_flag_events
        SELECT
            d.cig,
            'D1_BUYER_BUNCHING' AS rule_id,
            'BUYER_PATTERN' AS rule_scope,
            'PRIMARY_FLAG' AS ui_role,
            TRUE AS show_in_ui,
            'Art. 50 c.1 lett. a-b & Art. 14 D.Lgs. 36/2023' AS statutory_ref,
            json_object(
                'importo_lotto', d.importo_lotto,
                'art50_cap', d.art50_cap,
                'pct_of_cap', ROUND(100.0 * d.importo_lotto / d.art50_cap, 2),
                'buyer_standalone_awards', b.standalone_awards,
                'buyer_near_cap_count', b.near_cap_90_count,
                'buyer_near_cap_share_pct', ROUND(100.0 * b.near_cap_share, 1),
                'ratio_vs_regional_base', b.ratio_vs_regional_base
            )::VARCHAR AS evidence_json,
            'Legitimate framework ceilings sized to the Art. 50 cap or annual maintenance budgets scoped within fast-track direct procedures without splitting.' AS benign_explanation
        FROM gold_d1_cigs d
        JOIN gold_buyer_d1_patterns b USING (buyer_key)
        WHERE d.is_near_cap_90 = TRUE AND b.is_buyer_bunching_flagged = TRUE
    """)

    # D2-A Verified CPV Consecutive Rotation (3-digit CPV group)
    con.execute("""
        INSERT INTO gold_flag_events
        WITH ranked AS (
            SELECT
                e.cig,
                e.group_bucket,
                e.prev_cig,
                e.prev_date,
                e.current_date,
                e.days_since_previous,
                p.consecutive_cig_count,
                p.repeat_cig_count,
                p.distinct_gara_count,
                p.cumulative_value,
                ROW_NUMBER() OVER (
                    PARTITION BY e.cig
                    ORDER BY p.consecutive_cig_count DESC, p.cumulative_value DESC, e.supplier_key ASC
                ) AS rn
            FROM gold_d2_consecutive_events e
            JOIN gold_d2_pairs p
              ON e.d2_tier = p.d2_tier
             AND e.buyer_key = p.buyer_key
             AND e.supplier_key = p.supplier_key
             AND e.group_bucket = p.group_bucket
            WHERE e.d2_tier = 'D2A_VERIFIED_CPV'
        )
        SELECT
            cig,
            'D2A_ROTATION_VERIFIED_CPV' AS rule_id,
            'BUYER_SUPPLIER_PAIR' AS rule_scope,
            'PRIMARY_FLAG' AS ui_role,
            TRUE AS show_in_ui,
            'Art. 49 D.Lgs. 36/2023 (consecutive direct award >= EUR 5,000, 3-digit CPV group, distinct numero_gara)' AS statutory_ref,
            json_object(
                'cpv_group', group_bucket,
                'previous_cig', prev_cig,
                'previous_date', CAST(prev_date AS VARCHAR),
                'current_date', CAST(current_date AS VARCHAR),
                'days_since_previous', days_since_previous,
                'consecutive_cig_count', consecutive_cig_count,
                'repeat_cig_count', repeat_cig_count,
                'distinct_gara_count', distinct_gara_count,
                'cumulative_value', cumulative_value
            )::VARCHAR AS evidence_json,
            'Art. 49 c.4 motivated derogation (market structure / OEM exclusivity), distinct internal value bands (Art. 49 c.3), or distinct sub-categories within a 3-digit CPV group.' AS benign_explanation
        FROM ranked
        WHERE rn = 1
    """)

    # D2-B Placeholder CPV 99999999 Consecutive Direct Award (secondary, by oggetto_principale_contratto)
    con.execute("""
        INSERT INTO gold_flag_events
        WITH ranked AS (
            SELECT
                e.cig,
                e.group_bucket,
                e.prev_cig,
                e.prev_date,
                e.current_date,
                e.days_since_previous,
                p.consecutive_cig_count,
                p.repeat_cig_count,
                p.distinct_gara_count,
                p.cumulative_value,
                ROW_NUMBER() OVER (
                    PARTITION BY e.cig
                    ORDER BY p.consecutive_cig_count DESC, p.cumulative_value DESC, e.supplier_key ASC
                ) AS rn
            FROM gold_d2_consecutive_events e
            JOIN gold_d2_pairs p
              ON e.d2_tier = p.d2_tier
             AND e.buyer_key = p.buyer_key
             AND e.supplier_key = p.supplier_key
             AND e.group_bucket = p.group_bucket
            WHERE e.d2_tier = 'D2B_CPV_UNAVAILABLE'
        )
        SELECT
            cig,
            'D2B_REPEAT_CPV_UNAVAILABLE' AS rule_id,
            'BUYER_SUPPLIER_PAIR' AS rule_scope,
            'SECONDARY_FLAG' AS ui_role,
            TRUE AS show_in_ui,
            'Art. 49 D.Lgs. 36/2023 (consecutive direct award; CPV 99999999 placeholder, verify object text)' AS statutory_ref,
            json_object(
                'oggetto_principale_contratto', group_bucket,
                'cpv_badge', 'CPV_UNAVAILABLE',
                'previous_cig', prev_cig,
                'previous_date', CAST(prev_date AS VARCHAR),
                'current_date', CAST(current_date AS VARCHAR),
                'days_since_previous', days_since_previous,
                'consecutive_cig_count', consecutive_cig_count,
                'repeat_cig_count', repeat_cig_count,
                'distinct_gara_count', distinct_gara_count,
                'cumulative_value', cumulative_value
            )::VARCHAR AS evidence_json,
            'Because cod_cpv is placeholder 99999999, consecutive awards to the same vendor within the same broad contract type may cover unrelated categories; inspect tender object text before asserting rotation overlap.' AS benign_explanation
        FROM ranked
        WHERE rn = 1
    """)

    # D2 Repeat-Supplier Context Attribute (non-consecutive annual repeats >= 2 distinct numero_gara)
    con.execute("""
        INSERT INTO gold_flag_events
        WITH consec_cigs AS (
            SELECT DISTINCT cig FROM gold_d2_consecutive_events
        ),
        expanded AS (
            SELECT
                UNNEST(cigs) AS cig,
                d2_tier,
                group_bucket,
                repeat_cig_count,
                distinct_gara_count,
                cumulative_value
            FROM gold_d2_pairs
        ),
        ranked AS (
            SELECT
                e.*,
                ROW_NUMBER() OVER (
                    PARTITION BY e.cig
                    ORDER BY e.distinct_gara_count DESC, e.cumulative_value DESC, e.group_bucket ASC
                ) AS rn
            FROM expanded e
            ANTI JOIN consec_cigs c USING (cig)
        )
        SELECT
            cig,
            'D2_REPEAT_SUPPLIER_ATTR' AS rule_id,
            'CIG_ATTRIBUTE' AS rule_scope,
            'ATTRIBUTE' AS ui_role,
            TRUE AS show_in_ui,
            'Art. 49 D.Lgs. 36/2023 context (non-consecutive repeat supplier in same category; attribute only)' AS statutory_ref,
            json_object(
                'd2_tier', d2_tier,
                'category_bucket', group_bucket,
                'repeat_cig_count', repeat_cig_count,
                'distinct_gara_count', distinct_gara_count,
                'cumulative_value', cumulative_value
            )::VARCHAR AS evidence_json,
            'Non-consecutive repeat direct awards do not trigger consecutive Art. 49 rotation checks when another contractor intervened in the same category, or when this award is the first in a sequence.' AS benign_explanation
        FROM ranked
        WHERE rn = 1
    """)

    # D3 Buyer-Supplier Concentration
    con.execute("""
        INSERT INTO gold_flag_events
        WITH expanded AS (
            SELECT
                UNNEST(cigs) AS cig,
                buyer_award_count, buyer_total_spend, pair_award_count, pair_spend, spend_share, count_share, supplier_key
            FROM gold_d3_concentration
            WHERE is_d3_flagged = TRUE
        ),
        ranked AS (
            SELECT
                *,
                ROW_NUMBER() OVER (
                    PARTITION BY cig
                    ORDER BY spend_share DESC, pair_spend DESC, supplier_key ASC
                ) AS rn
            FROM expanded
        )
        SELECT
            cig,
            'D3_BUYER_SUPPLIER_CONCENTRATION' AS rule_id,
            'BUYER_SUPPLIER_PAIR' AS rule_scope,
            'PRIMARY_FLAG' AS ui_role,
            TRUE AS show_in_ui,
            'Arts. 1-3 & Art. 49 D.Lgs. 36/2023 (direct-award spend concentration)' AS statutory_ref,
            json_object(
                'buyer_award_count', buyer_award_count,
                'buyer_total_spend', buyer_total_spend,
                'pair_award_count', pair_award_count,
                'pair_spend', pair_spend,
                'spend_share_pct', ROUND(100.0 * spend_share, 1)
            )::VARCHAR AS evidence_json,
            'Small contracting authorities with modest annual award volume can show high single-vendor concentration when one specialized IT, energy, or maintenance contract dominates spend.' AS benign_explanation
        FROM ranked
        WHERE rn = 1
    """)

    # C1 Single Offer Attribute + SOURCE_CONFLICT_FALSE_SINGLE_BID diagnostic badge
    con.execute("""
        INSERT INTO gold_flag_events
        SELECT
            cig,
            'C1_SINGLE_OFFER_ATTR' AS rule_id,
            'CIG_ATTRIBUTE' AS rule_scope,
            'ATTRIBUTE' AS ui_role,
            TRUE AS show_in_ui,
            'Arts. 1, 3, 70-76 D.Lgs. 36/2023 (EU Single Market Scoreboard base-rate attribute)' AS statutory_ref,
            json_object(
                'part_offer_count', part_offer_count,
                'part_cf_count', part_cf_count,
                'numero_offerte_ammesse', n_amm,
                'num_imprese_offerenti', n_off,
                'provenance_badge', c1_badge,
                'structural_tag', structural_tag
            )::VARCHAR AS evidence_json,
            'Thin specialized regional markets, mandatory SOA/technical capacity thresholds, tight prezzario margins, Art. 76 exclusivity, or Art. 193 promoter right of first refusal.' AS benign_explanation
        FROM gold_c1_offers
        WHERE c1_is_single_offer = TRUE
    """)

    con.execute("""
        INSERT INTO gold_flag_events
        SELECT
            cig,
            'C1_SOURCE_CONFLICT_DISMISSAL' AS rule_id,
            'DATA_QUALITY_DIAGNOSTIC' AS rule_scope,
            'DIAGNOSTIC_BADGE' AS ui_role,
            TRUE AS show_in_ui,
            'ANAC PCP source cross-check (num_imprese_offerenti=1 overruled by partecipanti & n_amm)' AS statutory_ref,
            json_object(
                'part_offer_count', part_offer_count,
                'numero_offerte_ammesse', n_amm,
                'num_imprese_offerenti', n_off,
                'corroborated_by_n_amm', prevented_false_single_bid_corroborated
            )::VARCHAR AS evidence_json,
            'ANAC PCP frequently exports num_imprese_offerenti=1 on multi-bid tenders (~41% error rate); consortium-aware partecipanti and numero_offerte_ammesse confirm multiple genuine offers.' AS benign_explanation
        FROM gold_c1_offers
        WHERE prevented_false_single_bid = TRUE
    """)

    # C2 All-But-One Excluded (hidden in UI)
    con.execute("""
        INSERT INTO gold_flag_events
        SELECT
            cig,
            'C2_ALL_BUT_ONE_EXCLUDED' AS rule_id,
            'CIG_FLAG' AS rule_scope,
            'HIDDEN_OFFLINE' AS ui_role,
            FALSE AS show_in_ui,
            'Arts. 94-98, 101, 110 D.Lgs. 36/2023 (numero_offerte_escluse; sparse in 2024 PCP)' AS statutory_ref,
            json_object(
                'numero_offerte_escluse', n_esc,
                'numero_offerte_ammesse', n_amm,
                'num_imprese_offerenti', n_off
            )::VARCHAR AS evidence_json,
            'Mandatory automatic exclusions under Arts. 94-95 (DURC, tax compliance, bid bond) or Art. 110 abnormally low bid rejection.' AS benign_explanation
        FROM gold_c2_exclusions
        WHERE is_c2_flagged = TRUE
    """)

    # C3 Short Bidding Window (Open/Restricted ONLY, scored ONCE per procedure on representative CIG)
    con.execute("""
        INSERT INTO gold_flag_events
        SELECT
            representative_cig AS cig,
            'C3_SHORT_WINDOW_OPEN_RESTRICTED' AS rule_id,
            'PROCEDURE_FLAG' AS rule_scope,
            CASE WHEN is_c3_primary THEN 'PRIMARY_FLAG' ELSE 'SECONDARY_FLAG' END AS ui_role,
            TRUE AS show_in_ui,
            'Arts. 14 & 71-72 D.Lgs. 36/2023 & Reg. UE 2023/2495 (procedure-level below the 30-day reference, Open/Restricted only)' AS statutory_ref,
            json_object(
                'procedure', proc,
                'representative_cig', representative_cig,
                'lot_count', lot_count,
                'lot_cigs', lot_cigs,
                'window_days', window_days_min,
                'window_days_min', window_days_min,
                'window_days_max', window_days_max,
                'has_mixed_lot_windows', has_mixed_lot_windows,
                'importo_complessivo_gara', importo_complessivo_gara,
                'eu_threshold_value', eu_threshold_value,
                'is_above_eu', is_above_eu,
                'below_30d_reference', is_c3_below_30d,
                'below_30d_tier', below_30d_tier,
                'below_15d_minimum', is_c3_under_15d,
                'at_or_below_p10_decile', is_c3_decile,
                'procedure_p10_days', ROUND(p10_days, 1)
            )::VARCHAR AS evidence_json,
            'Because the legal clock starts at TED transmission and ANAC data_pubblicazione can lag it (1-5 days), 25-29d windows are weak cues; 15-24d windows may reflect an Art. 71 c.2 Prior Indicative Notice or urgency outside structured PCP fields; <15d windows fall below even the reduced minimum and warrant dossier verification.' AS benign_explanation
        FROM gold_c3_procedures
        WHERE is_c3_flagged = TRUE
    """)

    # Sibling lots of multi-lot C3 procedures receive a non-escalating reference attribute (0 signals)
    con.execute("""
        INSERT INTO gold_flag_events
        SELECT
            cig,
            'C3_PROCEDURE_LOT_REF' AS rule_id,
            'CIG_ATTRIBUTE' AS rule_scope,
            'ATTRIBUTE' AS ui_role,
            TRUE AS show_in_ui,
            'Arts. 14 & 71-72 D.Lgs. 36/2023 (sibling lot of a multi-lot procedure scored once on lead CIG)' AS statutory_ref,
            json_object(
                'representative_cig', representative_cig,
                'lot_count', lot_count,
                'lot_cigs', lot_cigs,
                'lot_window_days', lot_window_days,
                'window_days_min', window_days_min,
                'window_days_max', window_days_max,
                'below_30d_tier', below_30d_tier
            )::VARCHAR AS evidence_json,
            'Bidding windows apply at the procedure level; this lot is linked to the lead procedure CIG so multi-lot tenders do not multiply queue alerts.' AS benign_explanation
        FROM gold_c3_windows
        WHERE is_c3_flagged = TRUE
          AND is_representative_lot = FALSE
    """)

    # E1 Post-Award Variants
    con.execute("""
        INSERT INTO gold_flag_events
        SELECT
            cig,
            'E1_POST_AWARD_VARIANT' AS rule_id,
            'CIG_FLAG' AS rule_scope,
            'PRIMARY_FLAG' AS ui_role,
            TRUE AS show_in_ui,
            'Art. 120 D.Lgs. 36/2023 / Art. 106 D.Lgs. 50/2016 (count + motivo only; no amounts)' AS statutory_ref,
            json_object(
                'variant_count', variant_count,
                'is_multi_variant', is_multi_variant,
                'first_variant_date', CAST(first_variant_date AS VARCHAR),
                'last_variant_date', CAST(last_variant_date AS VARCHAR),
                'motivi_summary', motivi_summary
            )::VARCHAR AS evidence_json,
            'Legitimate unforeseen site conditions during civil works, mandatory Art. 60 / DL 50/2022 price-revision clauses, or pre-priced options budgeted in the initial tender.' AS benign_explanation
        FROM gold_e1_variants
    """)

    # 9. Deterministic Co-Occurrence Ranked Triage Queue (`gold_triage_queue`)
    # Ordering: (1) total_triage_signals = primary cig_flags + primary pair_buyer_flags + cooccurring_c1_bonus
    #           (2) secondary_flag_count (D2B consecutive placeholder CPV, C3 weak 25-29d below-30d reference)
    #           (3) effective_value DESC, cig ASC
    con.execute("""
        CREATE TABLE gold_triage_queue AS
        WITH flag_agg AS (
            SELECT
                cig,
                COUNT(DISTINCT rule_id) FILTER (
                    WHERE rule_id IN ('C3_SHORT_WINDOW_OPEN_RESTRICTED', 'E1_POST_AWARD_VARIANT')
                      AND ui_role = 'PRIMARY_FLAG'
                ) AS cig_flag_count,
                COUNT(DISTINCT rule_id) FILTER (
                    WHERE rule_id IN ('D1_BUYER_BUNCHING', 'D2A_ROTATION_VERIFIED_CPV', 'D3_BUYER_SUPPLIER_CONCENTRATION')
                      AND ui_role = 'PRIMARY_FLAG'
                ) AS pair_buyer_flag_count,
                COUNT(DISTINCT rule_id) FILTER (
                    WHERE ui_role = 'SECONDARY_FLAG'
                ) AS secondary_flag_count,
                LIST(DISTINCT rule_id ORDER BY rule_id) FILTER (WHERE show_in_ui = TRUE) AS ui_rule_ids
            FROM gold_flag_events
            GROUP BY cig
        ),
        repeat_cigs AS (
            SELECT DISTINCT UNNEST(cigs) AS cig FROM gold_d2_pairs
        ),
        win_primary AS (
            -- primary_supplier_name is taken from the SAME row as primary_supplier_key
            -- (deterministic tie-break on name), never ANY_VALUE across co-winners.
            SELECT
                cig,
                COUNT(DISTINCT supplier_key) AS winner_count,
                MIN(supplier_key) AS primary_supplier_key,
                ARG_MIN(supplier_name, supplier_key || chr(31) || supplier_name) AS primary_supplier_name,
                BOOL_OR(is_natural_person) AS has_natural_person_winner
            FROM winners
            GROUP BY cig
        ),
        cup_cnt AS (
            SELECT cig, COUNT(DISTINCT cup) AS cup_count FROM cup_tags GROUP BY cig
        )
        SELECT
            t.cig,
            t.source_month,
            t.proc_bucket,
            t.tipo_scelta_contraente,
            t.oggetto_principale_contratto,
            t.oggetto_lotto,
            t.cod_cpv,
            t.cpv_division,
            LEFT(t.cod_cpv, 3) AS cpv_group,
            t.importo_complessivo_gara,
            t.importo_lotto,
            a.importo_aggiudicazione,
            COALESCE(a.importo_aggiudicazione, t.importo_lotto, 0.0) AS effective_value,
            t.data_pubblicazione,
            t.data_scadenza_offerta,
            t.window_days,
            a.data_aggiudicazione_definitiva,
            t.buyer_key,
            t.buyer_name,
            w.winner_count,
            w.primary_supplier_key,
            w.primary_supplier_name,
            COALESCE(w.has_natural_person_winner, FALSE) AS has_natural_person_winner,
            t.is_pnrr_pnc,
            COALESCE(cu.cup_count, 0) AS cup_count,
            -- C1 base-rate attribute columns
            COALESCE(c1.c1_is_single_offer, FALSE) AS has_single_offer_attr,
            COALESCE(c1.c1_badge, '') AS c1_provenance_badge,
            COALESCE(c1.structural_tag, 'NONE') AS c1_structural_tag,
            COALESCE(c1.prevented_false_single_bid, FALSE) AS has_false_single_bid_conflict,
            -- D1 near-cap attribute, D2 rotation status & repeat attribute, C3 procedure-level below-30d tier
            COALESCE(d1.is_near_cap_90, FALSE) AS is_near_cap_attr,
            COALESCE(d2s.d2_rotation_status, 'NOT_APPLICABLE') AS d2_rotation_status,
            CASE WHEN rc.cig IS NOT NULL THEN TRUE ELSE FALSE END AS has_repeat_supplier_attr,
            CASE WHEN c3.is_representative_lot = TRUE THEN c3.below_30d_tier ELSE 'NONE' END
                AS c3_below_30d_tier,
            -- Variant count
            COALESCE(e1.variant_count, 0) AS variant_count,
            -- Deterministic co-occurrence counts
            COALESCE(f.cig_flag_count, 0) AS cig_flag_count,
            COALESCE(f.pair_buyer_flag_count, 0) AS pair_buyer_flag_count,
            COALESCE(f.secondary_flag_count, 0) AS secondary_flag_count,
            -- C1 adds +1 ONLY when co-occurring with another primary CIG/pair flag AND not structurally explained
            CASE
                WHEN COALESCE(c1.c1_is_single_offer, FALSE) = TRUE
                 AND COALESCE(c1.structural_tag, 'NONE') = 'NONE'
                 AND (COALESCE(f.cig_flag_count, 0) + COALESCE(f.pair_buyer_flag_count, 0)) >= 1
                THEN 1 ELSE 0
            END AS c1_cooccurrence_count,
            (
                COALESCE(f.cig_flag_count, 0)
                + COALESCE(f.pair_buyer_flag_count, 0)
                + CASE
                    WHEN COALESCE(c1.c1_is_single_offer, FALSE) = TRUE
                     AND COALESCE(c1.structural_tag, 'NONE') = 'NONE'
                     AND (COALESCE(f.cig_flag_count, 0) + COALESCE(f.pair_buyer_flag_count, 0)) >= 1
                    THEN 1 ELSE 0
                  END
            ) AS total_triage_signals,
            COALESCE(f.ui_rule_ids, []) AS ui_rule_ids
        FROM tenders t
        LEFT JOIN gold_award_rollup a USING (cig)
        LEFT JOIN win_primary w USING (cig)
        LEFT JOIN cup_cnt cu USING (cig)
        LEFT JOIN gold_c1_offers c1 USING (cig)
        LEFT JOIN gold_d1_cigs d1 USING (cig)
        LEFT JOIN gold_d2_rotation_status d2s USING (cig)
        LEFT JOIN gold_c3_windows c3 USING (cig)
        LEFT JOIN repeat_cigs rc USING (cig)
        LEFT JOIN gold_e1_variants e1 USING (cig)
        LEFT JOIN flag_agg f USING (cig)
    """)

    # 10. Collect complete summary statistics for `rule_summary.json` and `RED_FLAGS.md`
    total_tenders = int(con.execute("SELECT COUNT(*) FROM tenders").fetchone()[0])
    awarded_tenders = int(con.execute("SELECT COUNT(*) FROM gold_award_rollup").fetchone()[0])
    cohorts = dict(con.execute("SELECT proc_bucket, COUNT(*) FROM tenders GROUP BY 1").fetchall())
    cohorts_aw = dict(
        con.execute("SELECT t.proc_bucket, COUNT(*) FROM tenders t JOIN gold_award_rollup a USING (cig) GROUP BY 1").fetchall()
    )

    # D1 breakdown & 10k histogram
    d1_by_obj = con.execute("""
        SELECT obj_contr, COUNT(*), COUNT(*) FILTER (WHERE is_near_cap_90),
               COUNT(*) FILTER (WHERE is_near_cap_95), COUNT(*) FILTER (WHERE is_over_cap)
        FROM gold_d1_cigs GROUP BY 1 ORDER BY 1
    """).fetchall()
    d1_buyer_stats = con.execute("""
        SELECT
            COUNT(*) AS total_buyers,
            COUNT(*) FILTER (WHERE standalone_awards >= 3) AS buyers_ge3,
            COUNT(*) FILTER (WHERE near_cap_90_count >= 1) AS buyers_any_nc,
            COUNT(*) FILTER (WHERE near_cap_90_count >= 2) AS buyers_ge2_nc,
            COUNT(*) FILTER (WHERE is_buyer_bunching_flagged) AS buyers_flagged,
            COALESCE(SUM(near_cap_90_count) FILTER (WHERE is_buyer_bunching_flagged), 0) AS cigs_in_flagged_buyers
        FROM gold_buyer_d1_patterns
    """).fetchone()
    d1_hist = con.execute("""
        SELECT obj_contr, CAST(FLOOR(importo_lotto / 10000) * 10000 AS BIGINT) AS bin_eur, COUNT(*) AS cnt
        FROM gold_d1_cigs
        WHERE importo_lotto >= 80000 AND importo_lotto < 170000
        GROUP BY 1, 2 ORDER BY 1, 2
    """).fetchall()

    # D2 breakdown (consecutive Art. 49 flags over ALL-awards sequence, >=5k on current award only,
    # with explicit evaluable vs NOT_EVALUABLE denominators + repeat-supplier attribute)
    d2_status_rows = con.execute("""
        SELECT
            d2_tier,
            COUNT(*) FILTER (WHERE d2_rotation_status = 'EXEMPT_LT_5K') AS exempt_lt_5k,
            COUNT(*) FILTER (WHERE d2_rotation_status <> 'EXEMPT_LT_5K') AS ge5k_total,
            COUNT(*) FILTER (WHERE d2_rotation_status IN ('CONSECUTIVE_FLAGGED', 'ROTATED_DIFFERENT_SUPPLIER'))
                AS evaluable_ge5k,
            COUNT(*) FILTER (WHERE d2_rotation_status = 'NOT_EVALUABLE') AS not_evaluable_ge5k,
            COUNT(*) FILTER (WHERE d2_rotation_status = 'CONSECUTIVE_FLAGGED') AS consecutive_flagged
        FROM gold_d2_rotation_status
        GROUP BY d2_tier
    """).fetchall()
    d2_status_map = {
        r[0]: {
            "exempt_lt_5k": int(r[1]),
            "ge5k_total": int(r[2]),
            "evaluable_ge5k": int(r[3]),
            "not_evaluable_ge5k": int(r[4]),
            "consecutive_flagged": int(r[5]),
        }
        for r in d2_status_rows
    }
    d2_exempt_total = sum(v["exempt_lt_5k"] for v in d2_status_map.values())
    d2_pair_stats = {
        r[0]: {
            "repeat_pairs": int(r[1]),
            "consecutive_pairs": int(r[2]),
        }
        for r in con.execute("""
            SELECT
                d2_tier,
                COUNT(*) AS repeat_pairs,
                COUNT(*) FILTER (WHERE is_consecutive_flagged) AS consecutive_pairs
            FROM gold_d2_pairs
            GROUP BY d2_tier
        """).fetchall()
    }
    d2_repeat_cigs = dict(
        con.execute("""
            SELECT d2_tier, COUNT(DISTINCT cig)
            FROM (SELECT d2_tier, UNNEST(cigs) AS cig FROM gold_d2_pairs)
            GROUP BY d2_tier
        """).fetchall()
    )
    d2_consec_cigs = dict(
        con.execute("""
            SELECT d2_tier, COUNT(DISTINCT cig)
            FROM gold_d2_consecutive_events
            GROUP BY d2_tier
        """).fetchall()
    )
    # 2-digit division sensitivity check for D2-A (same all-awards sequence, >=5k on current award)
    d2a_2digit_consec_cigs = int(
        con.execute(f"""
            WITH base AS (
                SELECT
                    t.cig,
                    COALESCE(NULLIF(t.numero_gara, ''), t.cig) AS gara_id,
                    COALESCE(t.data_pubblicazione, a.data_aggiudicazione_definitiva) AS award_date,
                    t.buyer_key,
                    w.supplier_key,
                    t.importo_lotto,
                    LEFT(t.cod_cpv, 2) AS cpv_div
                FROM tenders t
                JOIN (SELECT DISTINCT cig, supplier_key FROM winners) w USING (cig)
                LEFT JOIN gold_award_rollup a USING (cig)
                WHERE t.proc_bucket = 'DIRECT_STANDALONE'
                  AND t.cod_cpv <> '' AND t.cod_cpv <> '99999999'
                  AND t.buyer_key <> '' AND w.supplier_key <> ''
            ),
            gara_lvl AS (
                SELECT buyer_key, cpv_div, gara_id,
                       MIN(award_date) AS gara_date, MIN(cig) AS min_cig,
                       LIST(DISTINCT supplier_key ORDER BY supplier_key) AS suppliers
                FROM base GROUP BY 1, 2, 3
            ),
            seq AS (
                SELECT *,
                    LAG(suppliers) OVER (
                        PARTITION BY buyer_key, cpv_div
                        ORDER BY gara_date ASC, min_cig ASC, gara_id ASC
                    ) AS prev_suppliers
                FROM gara_lvl
            )
            SELECT COUNT(DISTINCT b.cig)
            FROM base b
            JOIN seq s USING (buyer_key, cpv_div, gara_id)
            WHERE b.importo_lotto >= {ART49_ROTATION_EXEMPT_THRESHOLD}
              AND s.prev_suppliers IS NOT NULL
              AND list_contains(s.prev_suppliers, b.supplier_key)
        """).fetchone()[0]
    )

    # D3 breakdown
    d3_stats = con.execute("""
        SELECT
            COUNT(DISTINCT buyer_key) AS total_buyers,
            COUNT(DISTINCT buyer_key) FILTER (WHERE buyer_award_count >= 3) AS buyers_ge3,
            COUNT(DISTINCT buyer_key) FILTER (WHERE buyer_award_count >= 5) AS buyers_ge5,
            COUNT(DISTINCT buyer_key) FILTER (WHERE is_d3_flagged) AS flagged_buyers,
            COUNT(*) FILTER (WHERE is_d3_flagged) AS flagged_pairs,
            COUNT(DISTINCT buyer_key) FILTER (WHERE is_d3_strict_ge5) AS strict_ge5_buyers
        FROM gold_d3_concentration
    """).fetchone()
    d3_cigs = int(
        con.execute("SELECT COUNT(DISTINCT cig) FROM gold_flag_events WHERE rule_id = 'D3_BUYER_SUPPLIER_CONCENTRATION'").fetchone()[0]
    )

    # C1 breakdown
    c1_stats = con.execute("""
        SELECT
            COUNT(*) AS comp_aw,
            COUNT(*) FILTER (WHERE part_offer_count IS NOT NULL) AS has_part,
            COUNT(*) FILTER (WHERE part_offer_count = 1) AS part_eq1,
            COUNT(*) FILTER (WHERE c1_is_single_offer) AS single_offer_total,
            COUNT(*) FILTER (WHERE c1_badge = 'CORROBORATED') AS corroborated,
            COUNT(*) FILTER (WHERE c1_badge = 'SINGLE_SOURCE') AS single_source,
            COUNT(*) FILTER (WHERE c1_badge = 'SOURCE_CONFLICT') AS source_conflict,
            COUNT(*) FILTER (WHERE c1_badge = 'ZERO_ADMITTED_ANOMALY') AS zero_admitted,
            COUNT(*) FILTER (WHERE c1_badge = 'MISSING') AS missing_both,
            COUNT(*) FILTER (WHERE n_off = 1) AS raw_noff_eq1,
            COUNT(*) FILTER (WHERE prevented_false_single_bid) AS noff1_contradicted_part_offers,
            COUNT(*) FILTER (WHERE prevented_false_single_bid_corroborated) AS noff1_contradicted_both,
            COUNT(*) FILTER (WHERE n_off >= 2) AS noff_ge2_tot,
            COUNT(*) FILTER (WHERE n_off >= 2 AND part_cf_count >= 2) AS noff_ge2_part_agree,
            COUNT(*) FILTER (WHERE c1_is_single_offer AND structural_tag <> 'NONE') AS structural_total,
            COUNT(*) FILTER (WHERE c1_is_single_offer AND structural_tag = 'PROJECT_FINANCE_PROMOTER') AS struct_pf,
            COUNT(*) FILTER (WHERE c1_is_single_offer AND structural_tag = 'SOLE_SOURCE_EXCLUSIVITY') AS struct_excl,
            COUNT(*) FILTER (WHERE c1_is_single_offer AND structural_tag = 'CONTINUITY_EXTENSION') AS struct_cont
        FROM gold_c1_offers
    """).fetchone()

    # C2 breakdown
    c2_stats = con.execute("""
        SELECT
            COUNT(*) AS comp_aw,
            COUNT(*) FILTER (WHERE n_esc IS NOT NULL) AS non_null_nesc,
            COUNT(*) FILTER (WHERE n_esc >= 1) AS any_excluded,
            COUNT(*) FILTER (WHERE is_c2_flagged) AS all_but_one
        FROM gold_c2_exclusions
    """).fetchone()

    # C3 breakdown (PROCEDURE-LEVEL keyed on (buyer_key, numero_gara), with lot counts alongside)
    c3_proc_stats = con.execute("""
        SELECT
            COUNT(*) AS total_procs,
            COUNT(*) FILTER (WHERE is_above_eu) AS above_eu_procs_all,
            COUNT(*) FILTER (WHERE window_days_min > 0) AS pos_procs,
            COUNT(*) FILTER (WHERE is_date_anomaly) AS date_anomaly_procs,
            COUNT(*) FILTER (WHERE window_days_min > 0 AND is_above_eu) AS pos_above_eu_procs,
            COUNT(*) FILTER (WHERE has_mixed_lot_windows) AS mixed_window_procs,
            COUNT(*) FILTER (WHERE is_c3_below_30d) AS below_30d_procs,
            COUNT(*) FILTER (WHERE below_30d_tier = 'STRONG') AS tier_strong_lt15_procs,
            COUNT(*) FILTER (WHERE below_30d_tier = 'MODERATE') AS tier_moderate_15_24_procs,
            COUNT(*) FILTER (WHERE below_30d_tier = 'WEAK') AS tier_weak_25_29_procs,
            COUNT(*) FILTER (WHERE is_c3_decile) AS decile_le_p10_procs,
            COUNT(*) FILTER (WHERE is_c3_primary) AS c3_primary_procs,
            COUNT(*) FILTER (WHERE is_c3_flagged) AS c3_union_procs
        FROM gold_c3_procedures
    """).fetchone()
    c3_lot_stats = con.execute("""
        SELECT
            COUNT(*) AS total_lots,
            COUNT(*) FILTER (WHERE is_above_eu) AS above_eu_lots_all,
            COUNT(*) FILTER (WHERE lot_window_days > 0 AND is_above_eu) AS pos_above_eu_lots,
            COUNT(*) FILTER (WHERE is_c3_below_30d) AS below_30d_lots,
            COUNT(*) FILTER (WHERE below_30d_tier = 'STRONG') AS strong_lots,
            COUNT(*) FILTER (WHERE below_30d_tier = 'MODERATE') AS moderate_lots,
            COUNT(*) FILTER (WHERE below_30d_tier = 'WEAK') AS weak_lots
        FROM gold_c3_windows
    """).fetchone()
    c3_by_proc = con.execute("""
        SELECT proc, COUNT(*) AS tot_procs,
               COUNT(*) FILTER (WHERE is_above_eu) AS above_eu_procs,
               COUNT(*) FILTER (WHERE window_days_min > 0) AS pos_procs,
               ROUND(ANY_VALUE(p10_days), 1) AS p10, ROUND(ANY_VALUE(median_days), 1) AS med,
               COUNT(*) FILTER (WHERE is_c3_below_30d) AS below_30d_procs,
               COUNT(*) FILTER (WHERE below_30d_tier = 'STRONG') AS tier_strong_lt15,
               COUNT(*) FILTER (WHERE below_30d_tier = 'MODERATE') AS tier_moderate_15_24,
               COUNT(*) FILTER (WHERE below_30d_tier = 'WEAK') AS tier_weak_25_29,
               COUNT(*) FILTER (WHERE is_c3_decile) AS dec_le_p10_procs
        FROM gold_c3_procedures GROUP BY proc ORDER BY tot_procs DESC
    """).fetchall()

    # E1 breakdown
    e1_stats = con.execute("""
        SELECT
            COUNT(*) AS variant_cigs,
            COALESCE(SUM(variant_count), 0) AS total_variants,
            COUNT(*) FILTER (WHERE is_multi_variant) AS multi_variant_cigs
        FROM gold_e1_variants
    """).fetchone()

    # Queue co-occurrence summary
    queue_stats = con.execute("""
        SELECT
            COUNT(*) FILTER (WHERE total_triage_signals >= 3) AS ge3_signals,
            COUNT(*) FILTER (WHERE total_triage_signals = 2) AS eq2_signals,
            COUNT(*) FILTER (WHERE total_triage_signals = 1) AS eq1_signal,
            COUNT(*) FILTER (WHERE total_triage_signals = 0 AND secondary_flag_count > 0) AS secondary_only,
            COUNT(*) FILTER (WHERE total_triage_signals = 0 AND has_single_offer_attr) AS isolated_c1_only,
            COUNT(*) FILTER (WHERE c1_cooccurrence_count = 1) AS c1_cooccurring_with_flag,
            COUNT(*) FILTER (WHERE has_false_single_bid_conflict) AS false_single_bid_dismissals,
            COUNT(*) FILTER (WHERE has_repeat_supplier_attr) AS repeat_supplier_attr_cigs,
            COUNT(*) FILTER (WHERE d2_rotation_status = 'NOT_EVALUABLE') AS d2_not_evaluable_cigs
        FROM gold_triage_queue
    """).fetchone()

    d2a_s = d2_status_map.get(
        "D2A_VERIFIED_CPV",
        {"exempt_lt_5k": 0, "ge5k_total": 0, "evaluable_ge5k": 0, "not_evaluable_ge5k": 0, "consecutive_flagged": 0},
    )
    d2b_s = d2_status_map.get(
        "D2B_CPV_UNAVAILABLE",
        {"exempt_lt_5k": 0, "ge5k_total": 0, "evaluable_ge5k": 0, "not_evaluable_ge5k": 0, "consecutive_flagged": 0},
    )
    d2a_consec = int(d2_consec_cigs.get("D2A_VERIFIED_CPV", 0))
    d2b_consec = int(d2_consec_cigs.get("D2B_CPV_UNAVAILABLE", 0))

    summary: dict[str, Any] = {
        "schema_version": "1.2",
        "evaluated_utc": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "silver_db": silver_db.name,
        "totals": {
            "tenders": total_tenders,
            "awarded_cigs": awarded_tenders,
            "cohorts": {k: int(v) for k, v in cohorts.items()},
            "cohorts_awarded": {k: int(v) for k, v in cohorts_aw.items()},
        },
        "D1_threshold_bunching": {
            "denominator_direct_standalone": total_ds,
            "near_cap_90_cigs": nc_90,
            "near_cap_90_rate_pct": round(100.0 * regional_base_rate, 2),
            "near_cap_95_cigs": int(d1_totals[2]),
            "near_cap_95_rate_pct": round(100.0 * int(d1_totals[2]) / total_ds, 2) if total_ds else 0.0,
            "over_cap_cigs": int(d1_totals[3]),
            "buyer_pattern_share_threshold_pct": round(100.0 * buyer_share_threshold, 2),
            "buyers_total": int(d1_buyer_stats[0]),
            "buyers_ge3_standalone": int(d1_buyer_stats[1]),
            "buyers_any_near_cap": int(d1_buyer_stats[2]),
            "buyers_ge2_near_cap": int(d1_buyer_stats[3]),
            "buyers_flagged": int(d1_buyer_stats[4]),
            "cigs_in_flagged_buyers": int(d1_buyer_stats[5]),
            "by_object_type": [
                {
                    "obj_contr": r[0],
                    "total": int(r[1]),
                    "near_cap_90": int(r[2]),
                    "near_cap_95": int(r[3]),
                    "over_cap": int(r[4]),
                }
                for r in d1_by_obj
            ],
            "histogram_10k_eur": [
                {"obj_contr": r[0], "bin_start_eur": int(r[1]), "count": int(r[2])} for r in d1_hist
            ],
        },
        "D2_rotation": {
            "exempt_lt_5k_cigs": d2_exempt_total,
            "rule_semantics": "all_direct_awards_ordered_ge5k_current_only_with_NOT_EVALUABLE",
            "D2A_verified_cpv": {
                "category_level": "3-digit CPV group",
                "denominator_all_ge5k_cigs": d2a_s["ge5k_total"],
                "denominator_evaluable_cigs": d2a_s["evaluable_ge5k"],
                "not_evaluable_cigs": d2a_s["not_evaluable_ge5k"],
                "flagged_pairs": d2_pair_stats.get("D2A_VERIFIED_CPV", {}).get("consecutive_pairs", 0),
                "flagged_cigs": d2a_consec,
                "rate_on_evaluable_pct": round(100.0 * d2a_consec / d2a_s["evaluable_ge5k"], 2)
                if d2a_s["evaluable_ge5k"]
                else 0.0,
                "rate_on_all_ge5k_pct": round(100.0 * d2a_consec / d2a_s["ge5k_total"], 2)
                if d2a_s["ge5k_total"]
                else 0.0,
                "repeat_attr_pairs": d2_pair_stats.get("D2A_VERIFIED_CPV", {}).get("repeat_pairs", 0),
                "repeat_attr_cigs": int(d2_repeat_cigs.get("D2A_VERIFIED_CPV", 0)),
                "repeat_attr_rate_pct": round(
                    100.0 * int(d2_repeat_cigs.get("D2A_VERIFIED_CPV", 0)) / d2a_s["ge5k_total"], 2
                )
                if d2a_s["ge5k_total"]
                else 0.0,
                "sensitivity_2digit_consecutive_cigs": d2a_2digit_consec_cigs,
                "sensitivity_2digit_rate_on_all_ge5k_pct": round(
                    100.0 * d2a_2digit_consec_cigs / d2a_s["ge5k_total"], 2
                )
                if d2a_s["ge5k_total"]
                else 0.0,
            },
            "D2B_cpv_unavailable": {
                "category_level": "oggetto_principale_contratto",
                "denominator_all_ge5k_cigs": d2b_s["ge5k_total"],
                "denominator_evaluable_cigs": d2b_s["evaluable_ge5k"],
                "not_evaluable_cigs": d2b_s["not_evaluable_ge5k"],
                "flagged_pairs": d2_pair_stats.get("D2B_CPV_UNAVAILABLE", {}).get("consecutive_pairs", 0),
                "flagged_cigs": d2b_consec,
                "rate_on_evaluable_pct": round(100.0 * d2b_consec / d2b_s["evaluable_ge5k"], 2)
                if d2b_s["evaluable_ge5k"]
                else 0.0,
                "rate_on_all_ge5k_pct": round(100.0 * d2b_consec / d2b_s["ge5k_total"], 2)
                if d2b_s["ge5k_total"]
                else 0.0,
                "repeat_attr_pairs": d2_pair_stats.get("D2B_CPV_UNAVAILABLE", {}).get("repeat_pairs", 0),
                "repeat_attr_cigs": int(d2_repeat_cigs.get("D2B_CPV_UNAVAILABLE", 0)),
                "repeat_attr_rate_pct": round(
                    100.0 * int(d2_repeat_cigs.get("D2B_CPV_UNAVAILABLE", 0)) / d2b_s["ge5k_total"], 2
                )
                if d2b_s["ge5k_total"]
                else 0.0,
            },
        },
        "D3_concentration": {
            "buyers_total": int(d3_stats[0]),
            "buyers_ge3": int(d3_stats[1]),
            "buyers_ge5": int(d3_stats[2]),
            "flagged_buyers": int(d3_stats[3]),
            "flagged_pairs": int(d3_stats[4]),
            "flagged_cigs": d3_cigs,
            "buyer_rate_among_ge3_pct": round(100.0 * int(d3_stats[3]) / int(d3_stats[1]), 2)
            if d3_stats[1]
            else 0.0,
            "cig_rate_pct": round(100.0 * d3_cigs / total_ds, 2) if total_ds else 0.0,
            "sensitivity_buyers_ge5_flagged": int(d3_stats[5]),
        },
        "C1_single_offer_attribute": {
            "denominator_awarded_competitive": int(c1_stats[0]),
            "has_partecipanti": int(c1_stats[1]),
            "part_offers_eq1": int(c1_stats[2]),
            "single_offer_total": int(c1_stats[3]),
            "single_offer_rate_pct": round(100.0 * int(c1_stats[3]) / int(c1_stats[0]), 2)
            if c1_stats[0]
            else 0.0,
            "corroborated": int(c1_stats[4]),
            "single_source": int(c1_stats[5]),
            "source_conflict": int(c1_stats[6]),
            "zero_admitted_anomaly": int(c1_stats[7]),
            "missing_both": int(c1_stats[8]),
            "raw_noff_eq1": int(c1_stats[9]),
            "noff1_contradicted_by_part_offers": int(c1_stats[10]),
            "noff1_contradicted_by_both_part_and_namm": int(c1_stats[11]),
            "noff_ge2_total": int(c1_stats[12]),
            "noff_ge2_part_agree": int(c1_stats[13]),
            "structural_total": int(c1_stats[14]),
            "structural_project_finance": int(c1_stats[15]),
            "structural_sole_source": int(c1_stats[16]),
            "structural_continuity": int(c1_stats[17]),
        },
        "C2_all_but_one_excluded_hidden_ui": {
            "denominator_awarded_competitive": int(c2_stats[0]),
            "non_null_numero_offerte_escluse": int(c2_stats[1]),
            "any_excluded_ge1": int(c2_stats[2]),
            "all_but_one_flagged": int(c2_stats[3]),
            "show_in_ui": False,
        },
        "C3_short_window_open_restricted": {
            "scoring_unit": "procedure keyed on (buyer_key, numero_gara)",
            "eu_threshold_basis": "GREATEST(importo_complessivo_gara, importo_lotto)",
            "total_procedures": int(c3_proc_stats[0]),
            "above_eu_procedures_all": int(c3_proc_stats[1]),
            "positive_window_procedures": int(c3_proc_stats[2]),
            "non_positive_date_anomaly_procedures": int(c3_proc_stats[3]),
            "positive_above_eu_procedures": int(c3_proc_stats[4]),
            "procedures_with_mixed_lot_windows": int(c3_proc_stats[5]),
            "below_30d_reference_procedures": int(c3_proc_stats[6]),
            "below_30d_reference_rate_pct": round(
                100.0 * int(c3_proc_stats[6]) / int(c3_proc_stats[4]), 2
            )
            if c3_proc_stats[4]
            else 0.0,
            "tier_strong_lt15_procedures": int(c3_proc_stats[7]),
            "tier_moderate_15_24_procedures": int(c3_proc_stats[8]),
            "tier_weak_25_29_procedures": int(c3_proc_stats[9]),
            "decile_le_p10_procedures": int(c3_proc_stats[10]),
            "decile_le_p10_rate_pct": round(
                100.0 * int(c3_proc_stats[10]) / int(c3_proc_stats[2]), 2
            )
            if c3_proc_stats[2]
            else 0.0,
            "c3_primary_flagged_procedures": int(c3_proc_stats[11]),
            "c3_union_flagged_procedures": int(c3_proc_stats[12]),
            "lot_level_context": {
                "total_open_restricted_lots": int(c3_lot_stats[0]),
                "above_eu_lots_all": int(c3_lot_stats[1]),
                "positive_above_eu_lots": int(c3_lot_stats[2]),
                "below_30d_lots": int(c3_lot_stats[3]),
                "tier_strong_lt15_lots": int(c3_lot_stats[4]),
                "tier_moderate_15_24_lots": int(c3_lot_stats[5]),
                "tier_weak_25_29_lots": int(c3_lot_stats[6]),
            },
            "by_procedure": [
                {
                    "proc": r[0],
                    "total_procedures": int(r[1]),
                    "above_eu_procedures": int(r[2]),
                    "positive_window_procedures": int(r[3]),
                    "p10_days": r[4],
                    "median_days": r[5],
                    "below_30d_reference_procedures": int(r[6]),
                    "tier_strong_lt15_procedures": int(r[7]),
                    "tier_moderate_15_24_procedures": int(r[8]),
                    "tier_weak_25_29_procedures": int(r[9]),
                    "decile_le_p10_procedures": int(r[10]),
                }
                for r in c3_by_proc
            ],
        },
        "E1_post_award_variants": {
            "variant_cigs": int(e1_stats[0]),
            "total_variants": int(e1_stats[1]),
            "multi_variant_cigs": int(e1_stats[2]),
            "rate_of_all_tenders_pct": round(100.0 * int(e1_stats[0]) / total_tenders, 2)
            if total_tenders
            else 0.0,
            "rate_of_awarded_pct": round(100.0 * int(e1_stats[0]) / awarded_tenders, 2)
            if awarded_tenders
            else 0.0,
        },
        "triage_queue_cooccurrence": {
            "ge3_signals": int(queue_stats[0]),
            "eq2_signals": int(queue_stats[1]),
            "eq1_signal": int(queue_stats[2]),
            "secondary_only_no_primary_signal": int(queue_stats[3]),
            "isolated_c1_only_not_escalated": int(queue_stats[4]),
            "c1_cooccurring_with_primary_flag": int(queue_stats[5]),
            "false_single_bid_dismissal_candidates": int(queue_stats[6]),
            "repeat_supplier_attr_cigs": int(queue_stats[7]),
            "d2_not_evaluable_cigs": int(queue_stats[8]),
        },
    }

    con.execute("CREATE TABLE gold_rule_summary (summary_json VARCHAR)")
    con.execute("INSERT INTO gold_rule_summary VALUES (?)", [json.dumps(summary)])
    con.close()

    out_summary_json.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate M3 red-flag rules on a built silver DB")
    parser.add_argument("--silver-db", type=Path, required=True)
    parser.add_argument("--out-summary", type=Path, required=True)
    args = parser.parse_args()

    s = evaluate_rules(args.silver_db, args.out_summary)
    c3 = s["C3_short_window_open_restricted"]
    d2a = s["D2_rotation"]["D2A_verified_cpv"]
    d2b = s["D2_rotation"]["D2B_cpv_unavailable"]
    print(
        f"Evaluated {args.silver_db.name}: tenders={s['totals']['tenders']}, "
        f"D1_near90={s['D1_threshold_bunching']['near_cap_90_cigs']} "
        f"(buyers={s['D1_threshold_bunching']['buyers_flagged']}), "
        f"D2A_consec={d2a['flagged_cigs']}/{d2a['denominator_evaluable_cigs']}eval "
        f"({d2a['rate_on_evaluable_pct']}%, not_eval={d2a['not_evaluable_cigs']}), "
        f"D2B_consec={d2b['flagged_cigs']}/{d2b['denominator_evaluable_cigs']}eval "
        f"({d2b['rate_on_evaluable_pct']}%), "
        f"D3={s['D3_concentration']['flagged_cigs']}, "
        f"C1_part1={s['C1_single_offer_attribute']['part_offers_eq1']} "
        f"(false_noff1={s['C1_single_offer_attribute']['noff1_contradicted_by_part_offers']}), "
        f"C2={s['C2_all_but_one_excluded_hidden_ui']['all_but_one_flagged']}, "
        f"C3_procs={c3['below_30d_reference_procedures']}/{c3['positive_above_eu_procedures']} "
        f"(S={c3['tier_strong_lt15_procedures']}/M={c3['tier_moderate_15_24_procedures']}/W={c3['tier_weak_25_29_procedures']}) / "
        f"dec={c3['decile_le_p10_procedures']}, "
        f"E1={s['E1_post_award_variants']['variant_cigs']}"
    )


if __name__ == "__main__":
    main()
