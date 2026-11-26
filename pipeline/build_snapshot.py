"""M1 Offline N-Month Bronze -> Silver Ingestion Pipeline (Python + DuckDB).

Security invariant:
    Raw ANAC CSVs are ingested into an IN-MEMORY DuckDB connection. All 16-char
    natural-person tax codes (sole traders) are HMAC-SHA256 pseudonymized and
    their names redacted BEFORE writing curated silver tables into the output
    DuckDB file on disk. Zero unmasked natural-person PII ever touches disk.
"""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import duckdb

from pipeline.config import (
    ANAC_LICENCE,
    CF_CORP_11D_REGEX,
    CF_PERSON_16A_REGEX,
    COMPANION_FILES,
    HEALTH_BUYER_REGEX,
    HEALTH_CPV_PREFIXES,
    REDACTED_PERSON_NAME,
    SECONDARY_CONSORTIUM_ROLE_LIKE,
    SECONDARY_CONSORTIUM_ROLES_EXACT,
    TARGET_REGION,
)
from pipeline.manifest import (
    ManifestEntry,
    compute_sha256,
    discover_cig_month_files,
    load_manifest_tsv,
)
from pipeline.pii import load_hmac_salt, mask_person_tax_code


def _sql_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _sql_escape_opt(escape_char: str) -> str:
    # DuckDB expects single-byte escape literal: escape='"' or escape='\'
    return f"'{escape_char}'"


def _read_csv_sql(path: Path, escape_char: str) -> str:
    return (
        f"read_csv({_sql_quote(str(path))}, "
        f"delim=';', quote='\"', escape={_sql_escape_opt(escape_char)}, "
        f"header=true, all_varchar=true, strict_mode=true)"
    )


def _secondary_role_predicate(col: str = "ruolo") -> str:
    exact_list = ", ".join(_sql_quote(r) for r in SECONDARY_CONSORTIUM_ROLES_EXACT)
    like_clauses = " OR ".join(
        f"UPPER(COALESCE({col}, '')) LIKE {_sql_quote(p)}" for p in SECONDARY_CONSORTIUM_ROLE_LIKE
    )
    return f"(UPPER(TRIM(COALESCE({col}, ''))) IN ({exact_list}) OR {like_clauses})"


def _normalize_cf_sql(col: str) -> str:
    return f"UPPER(TRIM(REGEXP_REPLACE(TRIM(COALESCE({col}, '')), '^''+', '')))"


def _classify_cf_sql(norm_expr: str) -> str:
    return (
        f"CASE "
        f"WHEN {norm_expr} = '' THEN 'EMPTY' "
        f"WHEN REGEXP_MATCHES({norm_expr}, {_sql_quote(CF_CORP_11D_REGEX)}) THEN 'CORP_11D' "
        f"WHEN REGEXP_MATCHES({norm_expr}, {_sql_quote(CF_PERSON_16A_REGEX)}) THEN 'PERSON_16A' "
        f"ELSE 'OTHER' END"
    )


def _validate_manifest_file(
    path: Path,
    actual_rows: int,
    entry: ManifestEntry | None,
    verify_sha256: bool,
) -> dict[str, Any]:
    """Validate row count (and optionally SHA-256) against MANIFEST.tsv entry."""
    if entry is not None and entry.rows_counted is not None and actual_rows != entry.rows_counted:
        raise ValueError(
            f"Row-count mismatch for {path.name}: read {actual_rows}, "
            f"MANIFEST.tsv expects {entry.rows_counted}"
        )
    sha256_hex = entry.sha256 if entry is not None else ""
    if verify_sha256 or not sha256_hex:
        computed = compute_sha256(path)
        if entry is not None and entry.sha256 and computed != entry.sha256:
            raise ValueError(
                f"SHA-256 mismatch for {path.name}: computed {computed}, "
                f"MANIFEST.tsv expects {entry.sha256}"
            )
        sha256_hex = computed

    return {
        "file": path.name,
        "rows_read": actual_rows,
        "as_of_date": entry.as_of_date if entry else "",
        "server_last_modified_utc": entry.server_last_modified_utc if entry else "",
        "parse_mode": entry.parse_mode if entry else "strict, doubled-quote escapes",
        "escape": entry.escape_char if entry else '"',
        "sha256": sha256_hex,
        "vs_anac_log": entry.vs_anac_log if entry else "no_manifest_entry",
        "licence": entry.licence if entry else ANAC_LICENCE,
    }


def build_snapshot(
    data_dir: Path,
    out_db: Path,
    out_manifest: Path,
    months: list[str] | None = None,
    region: str = TARGET_REGION,
    verify_sha256: bool = False,
    salt_env_var: str = "APPALTI_HMAC_SALT",
) -> dict[str, Any]:
    """Build curated, PII-masked silver DuckDB snapshot + snapshot_manifest.json."""
    data_dir = data_dir.expanduser().resolve()
    out_db = out_db.expanduser().resolve()
    out_manifest = out_manifest.expanduser().resolve()
    out_db.parent.mkdir(parents=True, exist_ok=True)
    out_manifest.parent.mkdir(parents=True, exist_ok=True)

    salt_bytes, salt_source = load_hmac_salt(salt_env_var)
    manifest_entries = load_manifest_tsv(data_dir)
    cig_files = discover_cig_month_files(data_dir, months=months)

    # Fresh output silver DB so no old/unmasked pages can ever persist on disk
    if out_db.exists():
        out_db.unlink()
    wal_path = out_db.with_suffix(out_db.suffix + ".wal")
    if wal_path.exists():
        wal_path.unlink()

    # In-memory bronze DuckDB connection; raw PII never written to disk
    con = duckdb.connect(":memory:")
    con.execute("SET preserve_insertion_order = false")

    manifest_cig_files: list[dict[str, Any]] = []
    month_union_parts: list[str] = []

    # 1. Strictly load and validate each monthly CIG CSV
    for year, month, fpath in cig_files:
        ym = f"{year}_{month}"
        entry = manifest_entries.get(fpath.name)
        esc = entry.escape_char if entry else '"'
        tbl = f"bronze_cig_{ym}"
        con.execute(
            f"CREATE TEMP TABLE {tbl} AS "
            f"SELECT *, {_sql_quote(ym)} AS _source_month, {_sql_quote(fpath.name)} AS _source_file "
            f"FROM {_read_csv_sql(fpath, esc)}"
        )
        row_cnt = int(con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])

        # Verify every row's anno_pubblicazione and mese_pubblicazione match filename
        bad_ym = int(
            con.execute(
                f"SELECT COUNT(*) FROM {tbl} "
                f"WHERE TRIM(COALESCE(anno_pubblicazione, '')) <> {_sql_quote(year)} "
                f"   OR LPAD(TRIM(COALESCE(mese_pubblicazione, '')), 2, '0') <> {_sql_quote(month)}"
            ).fetchone()[0]
        )
        if bad_ym > 0:
            raise ValueError(
                f"Month consistency violation in {fpath.name}: {bad_ym} rows do not match {ym}"
            )

        rec = _validate_manifest_file(fpath, row_cnt, entry, verify_sha256)
        rec["role"] = "analytic_base"
        rec["month"] = ym
        manifest_cig_files.append(rec)
        month_union_parts.append(f"SELECT * FROM {tbl}")

    con.execute(f"CREATE TEMP TABLE bronze_cig_all AS {' UNION ALL '.join(month_union_parts)}")
    for year, month, _ in cig_files:
        con.execute(f"DROP TABLE bronze_cig_{year}_{month}")

    # 2. CIG-level broadened health filter & canonical tender deduplication
    cpv_in = ", ".join(_sql_quote(p) for p in HEALTH_CPV_PREFIXES)
    norm_buyer = _normalize_cf_sql("cf_amministrazione_appaltante")
    con.execute(f"""
        CREATE TEMP TABLE bronze_cig_tagged AS
        SELECT
            *,
            UPPER(TRIM(cig)) AS cig_norm,
            {norm_buyer} AS buyer_cf_norm,
            CASE
                WHEN LEFT(TRIM(COALESCE(cod_cpv, '')), 2) IN ({cpv_in})
                  OR REGEXP_MATCHES(
                        UPPER(COALESCE(denominazione_amministrazione_appaltante, '')),
                        {_sql_quote(HEALTH_BUYER_REGEX)}
                     )
                THEN 1 ELSE 0
            END AS row_is_health
        FROM bronze_cig_all
    """)

    # Track cross-month duplicate CIGs across N monthly files
    cross_month_dup_cigs = int(
        con.execute("""
            SELECT COUNT(*) FROM (
                SELECT cig_norm FROM bronze_cig_tagged
                GROUP BY cig_norm HAVING COUNT(DISTINCT _source_month) > 1
            )
        """).fetchone()[0]
    )

    con.execute("""
        CREATE TEMP TABLE cig_health_flags AS
        SELECT
            cig_norm,
            MAX(row_is_health) AS is_health,
            COUNT(*) AS raw_row_count,
            COUNT(DISTINCT _source_month) AS source_month_count
        FROM bronze_cig_tagged
        GROUP BY cig_norm
    """)

    # Canonical 1-row-per-CIG for target region (non-health)
    con.execute(f"""
        CREATE TEMP TABLE silver_tenders_raw AS
        WITH ranked AS (
            SELECT
                t.*,
                h.raw_row_count,
                ROW_NUMBER() OVER (
                    PARTITION BY t.cig_norm
                    ORDER BY
                        CASE WHEN TRIM(COALESCE(t.flag_prevalente, '')) = '1' THEN 0 ELSE 1 END,
                        t._source_month ASC,
                        COALESCE(t.cod_cpv, '') ASC
                ) AS rn
            FROM bronze_cig_tagged t
            JOIN cig_health_flags h ON t.cig_norm = h.cig_norm
            WHERE h.is_health = 0
              AND UPPER(TRIM(COALESCE(t.sezione_regionale, ''))) = {_sql_quote(region.upper())}
        )
        SELECT
            cig_norm AS cig,
            _source_month AS source_month,
            _source_file AS source_file,
            raw_row_count,
            UPPER(TRIM(COALESCE(cig_accordo_quadro, ''))) AS cig_accordo_quadro,
            TRIM(COALESCE(numero_gara, '')) AS numero_gara,
            TRIM(COALESCE(oggetto_gara, '')) AS oggetto_gara,
            TRIM(COALESCE(oggetto_lotto, '')) AS oggetto_lotto,
            TRY_CAST(importo_complessivo_gara AS DOUBLE) AS importo_complessivo_gara,
            TRY_CAST(n_lotti_componenti AS INTEGER) AS n_lotti_componenti,
            TRY_CAST(importo_lotto AS DOUBLE) AS importo_lotto,
            TRY_CAST(IMPORTO_SICUREZZA AS DOUBLE) AS importo_sicurezza,
            UPPER(TRIM(COALESCE(oggetto_principale_contratto, ''))) AS oggetto_principale_contratto,
            UPPER(TRIM(COALESCE(stato, ''))) AS stato,
            UPPER(TRIM(COALESCE(settore, ''))) AS settore,
            TRIM(COALESCE(provincia, '')) AS provincia,
            TRIM(COALESCE(luogo_istat, '')) AS luogo_istat,
            TRY_CAST(data_pubblicazione AS DATE) AS data_pubblicazione,
            TRY_CAST(data_scadenza_offerta AS DATE) AS data_scadenza_offerta,
            DATEDIFF('day', TRY_CAST(data_pubblicazione AS DATE), TRY_CAST(data_scadenza_offerta AS DATE))
                AS window_days,
            TRIM(COALESCE(cod_tipo_scelta_contraente, '')) AS cod_tipo_scelta_contraente,
            UPPER(TRIM(COALESCE(tipo_scelta_contraente, ''))) AS tipo_scelta_contraente,
            TRIM(COALESCE(cod_modalita_realizzazione, '')) AS cod_modalita_realizzazione,
            UPPER(TRIM(COALESCE(modalita_realizzazione, ''))) AS modalita_realizzazione,
            buyer_cf_norm AS buyer_cf_raw_norm,
            {_classify_cf_sql('buyer_cf_norm')} AS buyer_cf_class,
            TRIM(COALESCE(denominazione_amministrazione_appaltante, '')) AS buyer_name_raw,
            UPPER(TRIM(COALESCE(sezione_regionale, ''))) AS sezione_regionale,
            TRIM(COALESCE(cod_cpv, '')) AS cod_cpv,
            LEFT(TRIM(COALESCE(cod_cpv, '')), 2) AS cpv_division,
            TRIM(COALESCE(descrizione_cpv, '')) AS descrizione_cpv,
            TRIM(COALESCE(FLAG_URGENZA, '')) AS flag_urgenza,
            TRIM(COALESCE(MOTIVO_URGENZA, '')) AS motivo_urgenza,
            CASE WHEN TRIM(COALESCE(FLAG_PNRR_PNC, '')) = '1' THEN TRUE ELSE FALSE END AS is_pnrr_pnc,
            CASE
                WHEN UPPER(TRIM(COALESCE(tipo_scelta_contraente, ''))) = 'AFFIDAMENTO DIRETTO'
                     AND TRIM(COALESCE(cig_accordo_quadro, '')) = ''
                     AND UPPER(COALESCE(modalita_realizzazione, '')) NOT LIKE '%ACCORDO QUADRO%'
                     AND UPPER(COALESCE(modalita_realizzazione, '')) NOT LIKE '%TRACCIABILITA%'
                THEN 'DIRECT_STANDALONE'
                WHEN UPPER(TRIM(COALESCE(tipo_scelta_contraente, ''))) LIKE 'AFFIDAMENTO DIRETTO%'
                THEN 'DIRECT_OTHER'
                ELSE 'COMPETITIVE'
            END AS proc_bucket
        FROM ranked
        WHERE rn = 1
    """)

    # Secondary CPV rows for multi-CPV tenders in slice
    con.execute("""
        CREATE TEMP TABLE silver_tender_cpv_aux AS
        SELECT DISTINCT
            t.cig_norm AS cig,
            TRIM(COALESCE(t.cod_cpv, '')) AS cod_cpv,
            TRIM(COALESCE(t.descrizione_cpv, '')) AS descrizione_cpv,
            TRIM(COALESCE(t.flag_prevalente, '')) AS flag_prevalente
        FROM bronze_cig_tagged t
        JOIN silver_tenders_raw s ON t.cig_norm = s.cig
        WHERE TRIM(COALESCE(t.cod_cpv, '')) <> ''
          AND TRIM(COALESCE(t.cod_cpv, '')) <> s.cod_cpv
    """)

    # Compute per-month summary counts for snapshot_manifest.json
    per_month_rows = con.execute(f"""
        WITH m_raw AS (
            SELECT
                _source_month AS month,
                COUNT(*) AS raw_rows,
                COUNT(DISTINCT cig_norm) AS distinct_cigs_nationwide,
                COUNT(DISTINCT cig_norm) FILTER (
                    WHERE UPPER(TRIM(COALESCE(sezione_regionale, ''))) = {_sql_quote(region.upper())}
                ) AS region_all_cigs
            FROM bronze_cig_tagged
            GROUP BY 1
        ),
        m_slice AS (
            SELECT
                source_month AS month,
                COUNT(*) AS region_non_health_cigs,
                COUNT(*) FILTER (WHERE proc_bucket = 'DIRECT_STANDALONE') AS direct_standalone,
                COUNT(*) FILTER (WHERE proc_bucket = 'DIRECT_OTHER') AS direct_other,
                COUNT(*) FILTER (WHERE proc_bucket = 'COMPETITIVE') AS competitive,
                COUNT(*) FILTER (WHERE tipo_scelta_contraente IN ('PROCEDURA APERTA', 'PROCEDURA RISTRETTA'))
                    AS open_restricted
            FROM silver_tenders_raw
            GROUP BY 1
        )
        SELECT
            r.month, r.raw_rows, r.distinct_cigs_nationwide, r.region_all_cigs,
            COALESCE(s.region_non_health_cigs, 0),
            COALESCE(s.direct_standalone, 0),
            COALESCE(s.direct_other, 0),
            COALESCE(s.competitive, 0),
            COALESCE(s.open_restricted, 0)
        FROM m_raw r
        LEFT JOIN m_slice s ON r.month = s.month
        ORDER BY r.month
    """).fetchall()

    per_month_stats = [
        {
            "month": r[0],
            "raw_rows": int(r[1]),
            "distinct_cigs_nationwide": int(r[2]),
            "region_all_cigs": int(r[3]),
            "region_non_health_cigs": int(r[4]),
            "direct_standalone": int(r[5]),
            "direct_other": int(r[6]),
            "competitive": int(r[7]),
            "open_restricted": int(r[8]),
        }
        for r in per_month_rows
    ]

    # Free huge nationwide bronze_cig tables now that slice tenders & stats are materialized
    con.execute("DROP TABLE bronze_cig_tagged")
    con.execute("DROP TABLE bronze_cig_all")
    con.execute("DROP TABLE cig_health_flags")

    # 3. Load Jan 2026 companion base files + Nov CUP tag file, validate raw counts, filter to slice
    companion_manifest: list[dict[str, Any]] = []
    for spec in COMPANION_FILES:
        fpath = data_dir / spec.filename
        if not fpath.exists():
            raise FileNotFoundError(f"Required companion file missing: {fpath}")
        entry = manifest_entries.get(spec.filename)
        esc = entry.escape_char if entry else spec.escape
        csv_expr = _read_csv_sql(fpath, esc)

        # Count raw rows strictly before filtering to slice CIGs
        raw_cnt = int(con.execute(f"SELECT COUNT(*) FROM {csv_expr}").fetchone()[0])
        rec = _validate_manifest_file(fpath, raw_cnt, entry, verify_sha256)
        rec["role"] = spec.role
        rec["logical_name"] = spec.logical_name
        if not rec["as_of_date"]:
            rec["as_of_date"] = spec.expected_as_of_date
        companion_manifest.append(rec)

        cig_col = "CIG" if spec.logical_name == "cup" else "cig"
        con.execute(f"""
            CREATE TEMP TABLE slice_{spec.logical_name}_raw AS
            SELECT src.*
            FROM {csv_expr} src
            SEMI JOIN silver_tenders_raw t ON UPPER(TRIM(src.{cig_col})) = t.cig
        """)

    # 4. Deduplicate & transform companion tables using composite (cig, id_aggiudicazione) keys
    # 4a. Awards (aggiudicazioni)
    con.execute("""
        CREATE TEMP TABLE silver_awards AS
        WITH exact_dedup AS (
            SELECT DISTINCT * FROM slice_aggiudicazioni_raw
        )
        SELECT
            UPPER(TRIM(cig)) AS cig,
            TRIM(COALESCE(id_aggiudicazione, '')) AS id_aggiudicazione,
            MIN(TRY_CAST(data_aggiudicazione_definitiva AS DATE)) AS data_aggiudicazione_definitiva,
            MAX(TRY_CAST(importo_aggiudicazione AS DOUBLE)) AS importo_aggiudicazione,
            MAX(TRY_CAST(ribasso_aggiudicazione AS DOUBLE)) AS ribasso_aggiudicazione,
            MAX(TRY_CAST(num_imprese_offerenti AS INTEGER)) AS num_imprese_offerenti,
            MAX(TRY_CAST(numero_offerte_ammesse AS INTEGER)) AS numero_offerte_ammesse,
            MAX(TRY_CAST(numero_offerte_escluse AS INTEGER)) AS numero_offerte_escluse,
            MAX(TRY_CAST(num_imprese_invitate AS INTEGER)) AS num_imprese_invitate,
            ANY_VALUE(TRIM(COALESCE(criterio_aggiudicazione, ''))) AS criterio_aggiudicazione,
            ANY_VALUE(TRIM(COALESCE(esito, ''))) AS esito,
            ANY_VALUE(TRIM(COALESCE(FLAG_PROC_ACCELERATA, ''))) AS flag_proc_accelerata,
            COUNT(*) AS source_rows_merged
        FROM exact_dedup
        GROUP BY 1, 2
    """)

    # 4b. Winners (aggiudicatari) — strict composite join (cig, id_aggiudicazione) + quarantine orphans
    norm_win_cf = _normalize_cf_sql("w.codice_fiscale")
    con.execute(f"""
        CREATE TEMP TABLE winners_joined AS
        SELECT DISTINCT
            UPPER(TRIM(w.cig)) AS cig,
            TRIM(COALESCE(w.id_aggiudicazione, '')) AS id_aggiudicazione,
            {norm_win_cf} AS cf_norm,
            {_classify_cf_sql(norm_win_cf)} AS cf_class,
            TRIM(COALESCE(w.denominazione, '')) AS name_raw,
            UPPER(TRIM(COALESCE(w.ruolo, ''))) AS ruolo,
            UPPER(TRIM(COALESCE(w.tipo_soggetto, ''))) AS tipo_soggetto,
            CASE WHEN a.cig IS NOT NULL THEN TRUE ELSE FALSE END AS matched_award
        FROM slice_aggiudicatari_raw w
        LEFT JOIN silver_awards a
          ON UPPER(TRIM(w.cig)) = a.cig
         AND TRIM(COALESCE(w.id_aggiudicazione, '')) = a.id_aggiudicazione
    """)

    # 4c. Participants (partecipanti_base) — exact full-row dedup + consortium-aware offer count
    norm_part_cf = _normalize_cf_sql("codice_fiscale")
    sec_pred = _secondary_role_predicate("ruolo")
    con.execute(f"""
        CREATE TEMP TABLE participants_dedup_raw AS
        SELECT DISTINCT
            UPPER(TRIM(cig)) AS cig,
            {norm_part_cf} AS cf_norm,
            {_classify_cf_sql(norm_part_cf)} AS cf_class,
            TRIM(COALESCE(denominazione, '')) AS name_raw,
            UPPER(TRIM(COALESCE(ruolo, ''))) AS ruolo,
            UPPER(TRIM(COALESCE(tipo_soggetto, ''))) AS tipo_soggetto,
            CASE WHEN {sec_pred} THEN TRUE ELSE FALSE END AS is_secondary_consortium_role
        FROM slice_partecipanti_base_raw
    """)

    # 4d. Variants (varianti) — strict composite join (cig, id_aggiudicazione) + quarantine orphans
    con.execute("""
        CREATE TEMP TABLE variants_joined AS
        SELECT DISTINCT
            UPPER(TRIM(v.cig)) AS cig,
            TRIM(COALESCE(v.id_aggiudicazione, '')) AS id_aggiudicazione,
            TRIM(COALESCE(v.id_variante, '')) AS id_variante,
            COALESCE(
                NULLIF(TRIM(COALESCE(v.id_variante, '')), ''),
                TRIM(COALESCE(v.data_approvazione_variante, '')) || '|' || TRIM(COALESCE(v.motivo_variante, ''))
            ) AS variant_key,
            TRIM(COALESCE(v.cod_motivo_variante, '')) AS cod_motivo_variante,
            TRIM(COALESCE(v.motivo_variante, '')) AS motivo_variante_raw,
            REPLACE(TRIM(COALESCE(v.motivo_variante, '')), 'NELLU2019APPALTO', 'NELL''APPALTO')
                AS motivo_variante,
            TRY_CAST(v.data_approvazione_variante AS DATE) AS data_approvazione_variante,
            TRY_CAST(v.DATA_ATTO_AGGIUNTIVO AS DATE) AS data_atto_aggiuntivo,
            TRIM(COALESCE(v.CIG_PROROGA, '')) AS cig_proroga,
            CASE WHEN a.cig IS NOT NULL THEN TRUE ELSE FALSE END AS matched_award
        FROM slice_varianti_raw v
        LEFT JOIN silver_awards a
          ON UPPER(TRIM(v.cig)) = a.cig
         AND TRIM(COALESCE(v.id_aggiudicazione, '')) = a.id_aggiudicazione
    """)

    # 4e. Subcontracts (subappalti)
    norm_sub_cf = _normalize_cf_sql("codice_fiscale")
    norm_sub_buyer = _normalize_cf_sql("cf_subappaltante")
    con.execute(f"""
        CREATE TEMP TABLE subcontracts_dedup_raw AS
        SELECT DISTINCT
            UPPER(TRIM(cig)) AS cig,
            TRIM(COALESCE(id_subappalto, '')) AS id_subappalto,
            {norm_sub_buyer} AS subappaltante_cf_norm,
            {_classify_cf_sql(norm_sub_buyer)} AS subappaltante_cf_class,
            {norm_sub_cf} AS cf_norm,
            {_classify_cf_sql(norm_sub_cf)} AS cf_class,
            TRIM(COALESCE(denominazione, '')) AS name_raw,
            UPPER(TRIM(COALESCE(ruolo, ''))) AS ruolo,
            TRY_CAST(data_autorizzazione AS DATE) AS data_autorizzazione,
            TRIM(COALESCE(classe_importo, '')) AS classe_importo,
            TRIM(COALESCE(cod_cpv, '')) AS cod_cpv
        FROM slice_subappalti_raw
    """)

    # 4f. CUP tags (Nov 2026 as-of)
    con.execute("""
        CREATE TEMP TABLE silver_cup_tags AS
        SELECT DISTINCT
            UPPER(TRIM(CIG)) AS cig,
            UPPER(TRIM(CUP)) AS cup,
            DATE '2026-11-03' AS source_as_of_date
        FROM slice_cup_raw
        WHERE TRIM(COALESCE(CUP, '')) <> ''
    """)

    # 5. Collect ALL distinct 16-char natural-person CFs across slice & build Python HMAC map
    person_cfs_rows = con.execute("""
        SELECT DISTINCT cf_norm FROM (
            SELECT buyer_cf_raw_norm AS cf_norm FROM silver_tenders_raw WHERE buyer_cf_class = 'PERSON_16A'
            UNION ALL
            SELECT cf_norm FROM winners_joined WHERE cf_class = 'PERSON_16A'
            UNION ALL
            SELECT cf_norm FROM participants_dedup_raw WHERE cf_class = 'PERSON_16A'
            UNION ALL
            SELECT cf_norm FROM subcontracts_dedup_raw WHERE cf_class = 'PERSON_16A'
            UNION ALL
            SELECT subappaltante_cf_norm AS cf_norm FROM subcontracts_dedup_raw
            WHERE subappaltante_cf_class = 'PERSON_16A'
        )
    """).fetchall()

    con.execute("CREATE TEMP TABLE pii_hmac_map (cf_norm VARCHAR PRIMARY KEY, cf_masked VARCHAR)")
    if person_cfs_rows:
        mapped = [(cf, mask_person_tax_code(cf, salt_bytes)) for (cf,) in person_cfs_rows]
        con.executemany("INSERT INTO pii_hmac_map VALUES (?, ?)", mapped)

    # 6. Attach fresh output DuckDB file and write ONLY PII-masked silver tables
    con.execute(f"ATTACH {_sql_quote(str(out_db))} AS silver")

    con.execute(f"""
        CREATE TABLE silver.tenders AS
        SELECT
            t.cig,
            t.source_month,
            t.source_file,
            t.raw_row_count,
            t.cig_accordo_quadro,
            t.numero_gara,
            t.oggetto_gara,
            t.oggetto_lotto,
            t.importo_complessivo_gara,
            t.n_lotti_componenti,
            t.importo_lotto,
            t.importo_sicurezza,
            t.oggetto_principale_contratto,
            t.stato,
            t.settore,
            t.provincia,
            t.luogo_istat,
            t.data_pubblicazione,
            t.data_scadenza_offerta,
            t.window_days,
            t.cod_tipo_scelta_contraente,
            t.tipo_scelta_contraente,
            t.cod_modalita_realizzazione,
            t.modalita_realizzazione,
            COALESCE(m.cf_masked, t.buyer_cf_raw_norm) AS buyer_key,
            t.buyer_cf_class,
            CASE WHEN m.cf_masked IS NOT NULL THEN TRUE ELSE FALSE END AS buyer_is_natural_person,
            CASE WHEN m.cf_masked IS NOT NULL THEN {_sql_quote(REDACTED_PERSON_NAME)} ELSE t.buyer_name_raw END
                AS buyer_name,
            t.sezione_regionale,
            t.cod_cpv,
            t.cpv_division,
            t.descrizione_cpv,
            t.flag_urgenza,
            t.motivo_urgenza,
            t.is_pnrr_pnc,
            t.proc_bucket
        FROM silver_tenders_raw t
        LEFT JOIN pii_hmac_map m ON t.buyer_cf_raw_norm = m.cf_norm
    """)

    con.execute("CREATE TABLE silver.tender_cpv_aux AS SELECT * FROM silver_tender_cpv_aux")
    con.execute("CREATE TABLE silver.awards AS SELECT * FROM silver_awards")

    con.execute(f"""
        CREATE TABLE silver.winners AS
        SELECT DISTINCT
            w.cig,
            w.id_aggiudicazione,
            COALESCE(m.cf_masked, w.cf_norm) AS supplier_key,
            w.cf_class AS supplier_cf_class,
            CASE WHEN m.cf_masked IS NOT NULL THEN TRUE ELSE FALSE END AS is_natural_person,
            CASE WHEN m.cf_masked IS NOT NULL THEN {_sql_quote(REDACTED_PERSON_NAME)} ELSE w.name_raw END
                AS supplier_name,
            w.ruolo,
            w.tipo_soggetto
        FROM winners_joined w
        LEFT JOIN pii_hmac_map m ON w.cf_norm = m.cf_norm
        WHERE w.matched_award = TRUE
    """)

    con.execute(f"""
        CREATE TABLE silver.participants AS
        SELECT DISTINCT
            p.cig,
            COALESCE(m.cf_masked, p.cf_norm) AS participant_key,
            p.cf_class AS participant_cf_class,
            CASE WHEN m.cf_masked IS NOT NULL THEN TRUE ELSE FALSE END AS is_natural_person,
            CASE WHEN m.cf_masked IS NOT NULL THEN {_sql_quote(REDACTED_PERSON_NAME)} ELSE p.name_raw END
                AS participant_name,
            p.ruolo,
            p.tipo_soggetto,
            p.is_secondary_consortium_role
        FROM participants_dedup_raw p
        LEFT JOIN pii_hmac_map m ON p.cf_norm = m.cf_norm
    """)

    # Per-CIG consortium-aware offer summary (DATA_CONTRACT.md §4.1)
    con.execute("""
        CREATE TABLE silver.participant_summary AS
        WITH agg AS (
            SELECT
                cig,
                COUNT(*) AS participant_rows,
                COUNT(DISTINCT participant_key) FILTER (WHERE participant_key <> '') AS part_cf_count,
                COUNT(DISTINCT participant_key) FILTER (
                    WHERE participant_key <> '' AND is_secondary_consortium_role = FALSE
                ) AS part_primary_offer_count,
                COUNT(DISTINCT participant_key) FILTER (
                    WHERE participant_key <> '' AND is_secondary_consortium_role = TRUE
                ) AS part_secondary_member_count
            FROM silver.participants
            GROUP BY cig
        )
        SELECT
            cig,
            participant_rows,
            part_cf_count,
            CASE
                WHEN part_primary_offer_count = 0 AND part_cf_count > 0 THEN 1
                ELSE part_primary_offer_count
            END AS part_offer_count,
            part_secondary_member_count,
            CASE
                WHEN part_primary_offer_count = 0 AND part_cf_count > 0 THEN TRUE
                ELSE FALSE
            END AS only_secondary_roles_anomaly
        FROM agg
    """)

    con.execute("""
        CREATE TABLE silver.variants AS
        SELECT DISTINCT
            cig,
            id_aggiudicazione,
            id_variante,
            variant_key,
            cod_motivo_variante,
            motivo_variante,
            motivo_variante_raw,
            data_approvazione_variante,
            data_atto_aggiuntivo,
            cig_proroga
        FROM variants_joined
        WHERE matched_award = TRUE
    """)

    con.execute(f"""
        CREATE TABLE silver.subcontracts AS
        SELECT DISTINCT
            s.cig,
            s.id_subappalto,
            COALESCE(mb.cf_masked, s.subappaltante_cf_norm) AS subappaltante_key,
            s.subappaltante_cf_class,
            COALESCE(ms.cf_masked, s.cf_norm) AS subcontractor_key,
            s.cf_class AS subcontractor_cf_class,
            CASE WHEN ms.cf_masked IS NOT NULL THEN TRUE ELSE FALSE END AS is_natural_person,
            CASE WHEN ms.cf_masked IS NOT NULL THEN {_sql_quote(REDACTED_PERSON_NAME)} ELSE s.name_raw END
                AS subcontractor_name,
            s.ruolo,
            s.data_autorizzazione,
            s.classe_importo,
            s.cod_cpv
        FROM subcontracts_dedup_raw s
        LEFT JOIN pii_hmac_map mb ON s.subappaltante_cf_norm = mb.cf_norm
        LEFT JOIN pii_hmac_map ms ON s.cf_norm = ms.cf_norm
    """)

    con.execute("CREATE TABLE silver.cup_tags AS SELECT * FROM silver_cup_tags")

    # Quarantined composite-join orphans (masked!)
    con.execute("""
        CREATE TABLE silver.join_orphans AS
        SELECT
            'aggiudicatari' AS source_table,
            w.cig,
            w.id_aggiudicazione,
            COALESCE(m.cf_masked, w.cf_norm) AS entity_key,
            'missing_award_for_cig_id_aggiudicazione' AS reason
        FROM winners_joined w
        LEFT JOIN pii_hmac_map m ON w.cf_norm = m.cf_norm
        WHERE w.matched_award = FALSE
        UNION ALL
        SELECT
            'varianti' AS source_table,
            v.cig,
            v.id_aggiudicazione,
            v.variant_key AS entity_key,
            'missing_award_for_cig_id_aggiudicazione' AS reason
        FROM variants_joined v
        WHERE v.matched_award = FALSE
    """)

    # Quality & audit metrics table
    silver_counts = {
        "tenders": int(con.execute("SELECT COUNT(*) FROM silver.tenders").fetchone()[0]),
        "tender_cpv_aux": int(con.execute("SELECT COUNT(*) FROM silver.tender_cpv_aux").fetchone()[0]),
        "awards": int(con.execute("SELECT COUNT(*) FROM silver.awards").fetchone()[0]),
        "awarded_cigs": int(con.execute("SELECT COUNT(DISTINCT cig) FROM silver.awards").fetchone()[0]),
        "winners": int(con.execute("SELECT COUNT(*) FROM silver.winners").fetchone()[0]),
        "participants": int(con.execute("SELECT COUNT(*) FROM silver.participants").fetchone()[0]),
        "participant_cigs": int(
            con.execute("SELECT COUNT(*) FROM silver.participant_summary").fetchone()[0]
        ),
        "variants": int(con.execute("SELECT COUNT(*) FROM silver.variants").fetchone()[0]),
        "variant_cigs": int(con.execute("SELECT COUNT(DISTINCT cig) FROM silver.variants").fetchone()[0]),
        "subcontracts": int(con.execute("SELECT COUNT(*) FROM silver.subcontracts").fetchone()[0]),
        "subcontract_cigs": int(
            con.execute("SELECT COUNT(DISTINCT cig) FROM silver.subcontracts").fetchone()[0]
        ),
        "cup_tag_cigs": int(con.execute("SELECT COUNT(DISTINCT cig) FROM silver.cup_tags").fetchone()[0]),
        "join_orphans": int(con.execute("SELECT COUNT(*) FROM silver.join_orphans").fetchone()[0]),
        "distinct_natural_persons_masked": len(person_cfs_rows),
        "cross_month_duplicate_cigs": cross_month_dup_cigs,
        "direct_standalone_non_ordinary_settore": int(
            con.execute("""
                SELECT COUNT(*) FROM silver.tenders
                WHERE proc_bucket = 'DIRECT_STANDALONE' AND settore <> 'SETTORI ORDINARI'
            """).fetchone()[0]
        ),
        "placeholder_cpv_99999999": int(
            con.execute("SELECT COUNT(*) FROM silver.tenders WHERE cod_cpv = '99999999'").fetchone()[0]
        ),
    }

    con.execute("CREATE TABLE silver.ingest_quality_metrics (metric VARCHAR PRIMARY KEY, value BIGINT)")
    con.executemany(
        "INSERT INTO silver.ingest_quality_metrics VALUES (?, ?)",
        [(k, int(v)) for k, v in silver_counts.items()],
    )

    built_utc = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest_payload: dict[str, Any] = {
        "schema_version": "1.0",
        "built_utc": built_utc,
        "region": region,
        "licence": ANAC_LICENCE,
        "analytic_cutoff": "2026-01 (aggiudicazioni/subappalti 2026-01-15, cig 2026-01-16, varianti 2026-01-21, aggiudicatari/partecipanti 2026-01-23)",
        "cup_tag_as_of": "2026-11-03 (tag_only, separate from Jan 2026 analytic base)",
        "pii_masking": {
            "algorithm": "HMAC-SHA256 truncated 10 hex",
            "salt_source": salt_source,
            "redacted_name": REDACTED_PERSON_NAME,
            "distinct_natural_persons_masked": len(person_cfs_rows),
        },
        "months_loaded": [f"{y}_{m}" for y, m, _ in cig_files],
        "cig_files": manifest_cig_files,
        "companion_files": companion_manifest,
        "per_month_counts": per_month_stats,
        "silver_counts": silver_counts,
    }

    con.execute("CREATE TABLE silver.snapshot_manifest (manifest_json VARCHAR)")
    con.execute("INSERT INTO silver.snapshot_manifest VALUES (?)", [json.dumps(manifest_payload)])

    con.execute("DETACH silver")
    con.close()

    out_manifest.write_text(json.dumps(manifest_payload, indent=2) + "\n", encoding="utf-8")
    return manifest_payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Build PII-masked ANAC Lombardia silver snapshot")
    parser.add_argument("--data-dir", type=Path, required=True, help="Directory with ANAC CSVs")
    parser.add_argument("--out-db", type=Path, required=True, help="Output silver DuckDB path")
    parser.add_argument(
        "--out-manifest", type=Path, required=True, help="Output snapshot_manifest.json path"
    )
    parser.add_argument(
        "--months",
        nargs="*",
        default=None,
        help="Optional list of YYYY_MM months (default: all cig_csv_YYYY_MM.csv in data-dir)",
    )
    parser.add_argument("--region", default=TARGET_REGION, help="Target sezione_regionale")
    parser.add_argument(
        "--verify-sha256",
        action="store_true",
        help="Recompute and verify SHA-256 of every input CSV against MANIFEST.tsv",
    )
    args = parser.parse_args()

    payload = build_snapshot(
        data_dir=args.data_dir,
        out_db=args.out_db,
        out_manifest=args.out_manifest,
        months=args.months,
        region=args.region,
        verify_sha256=args.verify_sha256,
    )
    sc = payload["silver_counts"]
    print(
        f"Built {args.out_db.name}: months={len(payload['months_loaded'])}, "
        f"tenders={sc['tenders']}, awarded_cigs={sc['awarded_cigs']}, "
        f"winners={sc['winners']}, participants={sc['participants']}, "
        f"variants={sc['variants']}, orphans={sc['join_orphans']}, "
        f"masked_persons={sc['distinct_natural_persons_masked']}"
    )


if __name__ == "__main__":
    main()
