# DATA_CONTRACT.md — Appalti Review (ANAC BDNCP)

**Scope:** ANAC-only public-procurement integrity triage workbench (OpenCoesione is dropped; `cup_csv` and `FLAG_PNRR_PNC` are retained as lightweight project/funding tags only).  
**Runtime boundary:** Python + DuckDB run **strictly offline** (ingest, rule evaluation, evidence JSON generation, Postgres seeding). The deployed web application runs on **Next.js + TypeScript + Prisma + Zod** backed by **Neon Postgres** on **Vercel** (zero Python runtime).  
**Licence:** ANAC BDNCP open data is published under **`CC BY-SA 4.0`** (as stated on ANAC's dataset pages). Derived dataset exports preserve ANAC attribution and ShareAlike terms; application source code is licensed separately.

---

## 1. Region Selection & Broadened Health Filter

### 1.1 Broadened Health Exclusion Filter
A CIG is excluded from the analytic slice if **any** raw row for that `cig` in `cig_csv_YYYY_MM.csv` matches either rule:
1. **CPV rule:** `LEFT(TRIM(cod_cpv), 2) IN ('33', '85')` (medical equipment / health & social work services).
2. **Buyer-name rule:** `UPPER(denominazione_amministrazione_appaltante)` matches:
   ```regex
   (^|[^A-Z])(ASL|ASST|ATS|AUSL|ULSS|USL|IRCCS)([^A-Z]|$)|(AZIENDA SANITARIA|SOCIO.?SANITARI|OSPEDAL|POLICLINIC|AZIENDA ZERO)
   ```
   *(Word boundaries on short acronyms prevent national false exclusions on unrelated German/Italian place or school names, while matching identically to substring matching inside the top 3 regions.)*

Evaluating the filter at the CIG level (`MAX(is_health) = 1` across all raw rows per `cig`) prevents multi-CPV health tenders from leaking via a secondary non-health CPV row.

### 1.2 Post-Filter Recount & Selected Region (`cig_csv_2024_03.csv` Gate Baseline)
Excluding the national central bucket (`SEZIONE REGIONALE CENTRALE`: `24,240` non-health CIGs in March 2024), the top 3 regional sections after the broadened health filter are:

| Region (`sezione_regionale`) | Total Non-Health CIGs | Awarded | Direct Awards | **Competitive (Non-Direct)** | **Competitive Awarded** | **Open / Restricted** | **Open / Restr Awarded** | Negotiated | Variants | Subcontracts |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`SEZIONE REGIONALE LOMBARDIA`** | **4,647** | 4,223 (90.9%) | 4,013 | **634** | **417** | **247** | **196** | 197 | 27 | 21 |
| `SEZIONE REGIONALE EMILIA ROMAGNA` | 4,122 | 3,853 (93.5%) | 3,803 | 319 | 198 | 107 | 66 | 104 | 7 | 12 |
| `SEZIONE REGIONALE VENETO` | 3,991 | 3,858 (96.7%) | 3,635 | 356 | 275 | 119 | 104 | 143 | 40 | 34 |

**Selected region: `SEZIONE REGIONALE LOMBARDIA`.**  
Under the agreed criterion (*pick Veneto unless Lombardy clearly wins on competitive-procedure volume after the recount*), Lombardia wins decisively: **1.78×** Veneto's competitive CIGs (`634` vs. `356`), **1.52×** awarded competitive CIGs (`417` vs. `275`), and **2.08×** open/restricted tenders (`247` vs. `119`; `196` vs. `104` awarded).

---

## 2. Frozen Analytic Snapshot Cut-Off & Full-Year 2024 Source Manifest

The **analytic snapshot is frozen at the January 2026 base files**, covering **full-year 2024** (`cig_csv_2024_01.csv` … `cig_csv_2024_12.csv`, `1,228,909` rows nationwide). March 2024 (`cig_csv_2024_03.csv`, `90,730` rows) is retained as the **`N = 1` regression fixture**. October/November `partecipanti` deltas and the November `cup_csv` file are strictly separated from analytic metrics and used only for the **Lineage Demo** (and CUP tagging, explicitly displaying its November as-of date).

### 2.1 Monthly CIG Files (`cig_csv_2024_01.csv` … `cig_csv_2024_12.csv`)
All 12 files parse strictly with `;`-delimiter, `"`-quotes, and doubled-quote escapes (`escape='"'`). Every row's `anno_pubblicazione`/`mese_pubblicazione` matches its filename. ANAC's `cig-2024` publication log lists TTL files only, so there is no upstream CSV row-count log entry for these 12 files. Note strong seasonality: January is smallest (`40,382` rows, PCP switch-over month) and December is largest (`148,140` rows, year-end).

| File | Role | As-Of Date | Server `Last-Modified` (UTC) | Rows (Strict) | SHA-256 (CSV, first 12 hex) |
|---|---|---|---:|---:|---|
| `cig_csv_2024_01.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:21:44Z` | `40,382` | `0d67ea3d7455` |
| `cig_csv_2024_02.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:21:00Z` | `92,529` | `3cd35d5a0e38` |
| `cig_csv_2024_03.csv` *(N=1 fixture)* | `analytic_base` | `2026-01-16` | `2026-01-16T14:23:10Z` | `90,730` | `a3597af8af7e` |
| `cig_csv_2024_04.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:22:56Z` | `99,171` | `99ab751a50fd` |
| `cig_csv_2024_05.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:22:48Z` | `116,840` | `83a9f896d921` |
| `cig_csv_2024_06.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:22:27Z` | `104,587` | `3c7d9d6539d8` |
| `cig_csv_2024_07.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:24:57Z` | `112,520` | `a3fd1c25ea74` |
| `cig_csv_2024_08.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:23:32Z` | `70,183` | `8ae89e7be5f9` |
| `cig_csv_2024_09.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:23:34Z` | `99,726` | `d26f451d5e22` |
| `cig_csv_2024_10.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:22:14Z` | `129,313` | `8472694273c9` |
| `cig_csv_2024_11.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:21:54Z` | `124,788` | `7984201b81e4` |
| `cig_csv_2024_12.csv` | `analytic_base` | `2026-01-16` | `2026-01-16T14:21:06Z` | `148,140` | `128cfc945f29` |
| **Total 2024 CIG files (12 months)** | `analytic_base` | `2026-01-16` | — | **`1,228,909`** | — |

### 2.2 Companion Base & Lineage Files

| Table / File | Role | As-Of Date | Server `Last-Modified` (UTC) | Rows (Strict) | Parse Mode | SHA-256 (CSV, first 12 hex) |
|---|---|---|---:|---:|---|---|
| `aggiudicazioni_csv.csv` | `analytic_base` | `2026-01-15` | `2026-01-15T14:11:37Z` | `4,862,077` | `;` / `"` / `escape='"'` | `90e7e5f7c7bc` |
| `aggiudicatari_csv.csv` | `analytic_base` | `2026-01-23` | `2026-01-23T12:00:56Z` | `5,437,334` | `;` / `"` / `escape='"'` | `8cf5e7ebae4a` |
| `partecipanti_csv.csv` | `analytic_base` | `2026-01-23` | `2026-01-23T13:11:24Z` | `8,044,052` | `;` / `"` / `escape='"'` | `d0f09d5c8888` |
| `varianti_csv.csv` | `analytic_base` | `2026-01-21` | `2026-01-21T13:45:55Z` | `321,294` | `;` / `"` / `escape='"'` | `850031c80ba7` |
| `subappalti_csv.csv` | `analytic_base` | `2026-01-15` | `2026-01-15T14:21:36Z` | `334,301` | `;` / `"` / `escape='"'` | `fd7fb5aecf29` |
| `cup_csv.csv` | `tag_and_lineage` | `2026-11-03` | `2026-11-03T14:06:53Z` | `7,237,211` | `;` / `"` / `escape='"'` | `a54adac2e0a2` |
| `20261001-partecipanti_csv.csv` | `lineage_demo` | `2026-10-05` | `2026-10-05T09:22:16Z` | `451,262` | `;` / `"` / `escape='\'` | `7200f2ed60f6` |
| `20261101-partecipanti_csv.csv` *(ver 4/4)* | `lineage_demo` | `2026-11-03` | `2026-11-03T13:40:32Z` | `327,089` | `;` / `"` / `escape='\'` | `5430bc6984d4` |
| `partecipanti_csv_logCsv.csv` | `lineage_meta` | `2026-11-03` | `2026-11-03T13:43:06Z` | `171` | `;` / `"` / `escape='"'` | `2e2a29c32d99` |

**Manifest invariant:** Every ingest run writes an immutable `snapshot_manifest.json` storing each input file's `filename`, `role`, `as_of_date`, `server_last_modified_utc`, `sha256`, `rows_read`, `rows_after_dedup`, `parse_escape`, `parent_base_date` (for deltas), and **per-month CIG counts** (`raw_rows`, `lombardia_non_health_cigs`, `direct_standalone`, `competitive`).

---

## 3. Parse Settings & Ingestion Contract

1. **Bronze load (strict VARCHAR):** Every CSV loads with `delim=';'`, `quote='"'`, `header=true`, `all_varchar=true`, `strict_mode=true`.
   - Base files (including all 12 `cig_csv_2024_MM.csv` files): `escape='"'` (RFC-4180 doubled quotes `""`).
   - Monthly `partecipanti` deltas (`20261001-*`, `20261101-*`): `escape='\'` (backslash escapes `\"`).
   - Fail-fast check: if a file listed in `MANIFEST.tsv` yields a row count differing from `rows_counted`, or fails strict CSV parsing, ingest aborts with a non-zero exit code.
   - Monthly CIG consistency check: verify every row's `anno_pubblicazione` and `mese_pubblicazione` match its filename `cig_csv_YYYY_MM.csv`.
2. **Silver type casting:** Cast numerics (`importo_lotto`, `importo_aggiudicazione`, `IMPORTO_SICUREZZA`, `num_imprese_offerenti`, `numero_offerte_ammesse`, `numero_offerte_escluse`) and dates (`data_pubblicazione`, `data_scadenza_offerta`, `data_aggiudicazione_definitiva`, `data_approvazione_variante`) via `TRY_CAST`; log non-null cast failures to `ingest_quality_metrics`.
3. **Identifier normalization:**
   - `cig`: `UPPER(TRIM(cig))` (`CIG` in `cup_csv.csv`).
   - Tax codes (`cf_amministrazione_appaltante`, `codice_fiscale`, `cf_subappaltante`): `UPPER(REGEXP_REPLACE(TRIM(cf), '^''+', ''))` (strips leading Excel-apostrophe artifacts such as `'0...`). Classify each normalized code as `CORP_11D` (`^[0-9]{11}$`), `PERSON_16A` (`^[A-Z0-9]{16}$`), or `OTHER` (`CFAVCP-*` internal buyer codes, truncated/extra-digit typos, foreign VATs).

---

## 4. Tables, Keys, Joins, & Deduplication Rules

Baseline slice counts below are verified on the **March 2024 `N = 1` regression fixture** (`SEZIONE REGIONALE LOMBARDIA`); full 12-month counts are recorded in `snapshot_manifest.json` during M1.

| Silver Table | Grain / Primary Key | Join Rule | Deduplication & Normalization Rule | March 2024 Lombardia Fixture |
|---|---|---|---|---|
| `tenders` (from `cig_csv_YYYY_MM.csv`) | `cig` (1 row/CIG) | Root entity | `cig` is **not unique** in raw CSV (`414` multi-CPV CIGs nationwide in `2024_03`). Prefer `flag_prevalente = '1'` for canonical `cod_cpv`/`descrizione_cpv`; store secondary CPVs in `tender_cpv_aux`; evaluate health filter across all rows per `cig`. | `4,660` raw → **`4,647`** distinct CIGs (`159` PNRR-flagged) |
| `awards` (from `aggiudicazioni`) | `(cig, id_aggiudicazione)` | `tenders.cig = awards.cig` | Exact full-row dedup first, keyed on `(cig, id_aggiudicazione)`. **Never join child tables on `id_aggiudicazione` alone** (`335` values shared across up to `24` CIGs in March slice). | `4,225` raw → **`4,224`** `(cig, id_aggiudicazione)` across **`4,223`** CIGs |
| `winners` (from `aggiudicatari`) | `(cig, id_aggiudicazione, supplier_key, ruolo)` | **`cig` AND `id_aggiudicazione`** to `awards` | Exact dedup after CF normalization & PII masking. Rows failing composite `(cig, id_aggiudicazione)` match are quarantined in `join_orphans`. | `4,432` raw → **`4,430`** matched (`4,428` deduped rows) |
| `participants` (from `partecipanti_base`) | `(cig, participant_key, ruolo)` | `cig` to `tenders` *(no `id_aggiudicazione`)* | Mandatory exact full-row dedup (`1.74%` exact dups globally) before computing both `participant_cf_count` and **consortium-aware `offer_count`** (see §4.1). | `6,633` raw → **`6,615`** deduped rows (`6,603` distinct `(cig, cf)`) |
| `variants` (from `varianti`) | `(cig, id_aggiudicazione, variant_key)` | **`cig` AND `id_aggiudicazione`** to `awards` | Exact dedup on `(cig, id_aggiudicazione, COALESCE(id_variante, data_approvazione_variante \|\| motivo_variante))`. **No amount fields exist.** Normalize `NELLU2019APPALTO` → `NELL'APPALTO` for display while keeping raw text. | `31` raw → **`31`** variants across **`27`** CIGs (`31 / 31` matched both keys) |
| `subcontracts` (from `subappalti`) | `(cig, id_subappalto, sub_key)` | `cig` to `tenders` | Exact dedup after CF normalization & PII masking. Contextual execution metadata only. | `49` rows across **`21`** CIGs |
| `cup_tags` (from `cup_csv`) | `(cig, cup)` | `UPPER(TRIM(CIG)) = tenders.cig` | Exact dedup on `(cig, cup)`. Tag-only; carry `as_of_date = 2026-11-03` explicitly. | **`463`** CIGs with ≥1 CUP |

### 4.1 Consortium-Aware Offer Counting Rule (`participants`)
Because ANAC's `partecipanti` table emits one row per member firm in a temporary grouping (RTI) or consortium, raw `COUNT(DISTINCT participant_key)` over-counts offers. To compute **`part_offer_count`** per `cig`, exclude secondary/non-lead member roles (case-insensitive):
- `MANDANTE`, `01-MANDANTE`, `MANDANTE IN RTI`
- `CONSORZIAT%` (covers `CONSORZIATO ESECUTORE DI UN CONSORZIO O CONSORZIATO NON ESECUTORE CHE FORNISCE REQUISITI AL CONSORZIO`), `05-CONSORZIATA`, `03-ASSOCIATA`
- `%AUSILIARIA%` (`IMPRESA AUSILIARIA`, `AUSILIARIA`)
- `IMPRESA COOPTATA`, `SUBAPPALTATORE QUALIFICANTE%`

Lead/standalone rows (`OPERATORE ECONOMICO MONOSOGGETTIVO`, `MONOSOGGETTIVO`, `MANDATARIA`, `02-MANDATARIA`, `MANDATARIO IN RTI`, `04-CAPOGRUPPO`, `CONSORZIO*`, or `NULL`) count as distinct offers (`COUNT(DISTINCT participant_key)`). If a CIG has participants exclusively labeled with secondary roles (`primary_count = 0` while `raw_cf_count > 0`), fall back to `1` offer and log an anomaly flag.

### 4.2 Statutory Scope Assertion (`DIRECT_STANDALONE`)
Every `DIRECT_STANDALONE` CIG is tested to confirm `settore = 'SETTORI ORDINARI'` (verified `2,574 / 2,574` on March 2024), ensuring D.Lgs. 36/2023 Arts. 49 and 50 apply as written. If any month in full-year 2024 introduces `SETTORI SPECIALI` standalone direct awards, the ingest test suite surfaces them explicitly so they are tagged or excluded from Art. 49/50 caps rather than silently misclassified.

---

## 5. Delta Lineage Rules (Lineage Demo Only — Counts-Only Diff)

The October (`20261001`) and November (`20261101`) `partecipanti` deltas and `partecipanti_csv_logCsv.csv` run in an isolated **Lineage Demo** pipeline, completely separate from the frozen January 2026 analytic tables.

1. **Parent Base Date Guard (`data` column in `partecipanti_csv_logCsv.csv`):**
   - Verified across all `171` log rows: `data` is the **parent base publication date** (`12-02-2024` for 2024–2025 deltas; `15-01-2026` for the Jan 2026 base and all 2026 deltas).
   - **Hard ingest invariant:** The lineage pipeline **refuses to apply any delta whose log `data` value does not match the loaded base's `data`** (`15-01-2026`), raising `ParentBaseMismatchError`.
2. **Same-Name Regeneration Log:**
   - `26 / 97` distinct `nome_risorsa` resources in `partecipanti_csv_logCsv.csv` were regenerated >1× under the identical filename (e.g., `20261101-partecipanti_csv.csv` rebuilt 4× on `2026-11-03`, shrinking `327,708 → 327,195 → 327,100 → 327,089`).
   - Resource identity is `(nome_risorsa, ultimaModifica, sha256)`, never filename alone.
3. **Replace-by-CIG Documented as an Unverified Assumption (Counts-Only Summary):**
   - **Verified:** Deduplication is required (`0.48%` exact dups in Oct, `0.38%` in Nov; `21,603 / 21,656 = 99.8%` of CIGs in Oct ∩ Nov have identical CF sets).
   - **Not verified:** On the `53` CIGs (`0.2%`) where Oct and Nov differ (`12` Nov supersets, `5` Nov subsets, `21` disjoint, `15` partial), ANAC publishes no insert/update/delete column, and the award cross-check (`602` Nov-alone vs. `600` Oct ∪ Nov on `1,244` shared CIGs) was a tie.
   - **MVP scope:** The Lineage Panel surfaces the parent-base guard status, the regeneration log, orphan prefix breakdown (`BC*`, `BD*`, `BB*`, `BA*`, `B9*` from the un-downloaded Feb–Sep 2026 gap), and a **counts-only** summary comparing `replace_by_cig_assumed` vs. `union` (no per-CIG diff browser in MVP).

---

## 6. Known Upstream Data-Quality Quirks

1. **Placeholder CPV `99999999` (`Cpv prevalente non disponibile`):** Present on **`77.5%`** of Lombardia March 2024 CIGs (`81.7%` of standalone direct awards; `43.2%` of competitive). Never treat `cpv_div = '99'` as a real matching CPV division.
2. **PCP `num_imprese_offerenti = 1` false single-bid bug:** In March 2024 Lombardia competitive awards, `num_imprese_offerenti >= 2` agrees with `partecipanti` (`>= 2` CFs) on **`139 / 140` (`99.3%`)**, whereas `num_imprese_offerenti = 1` is contradicted by `partecipanti` (`>= 2` firms) on **`60 / 128`**, and even after collapsing consortium members, **`53 / 128` (`41.4%`)** still have `>= 2` offers (`51` of which also have `numero_offerte_ammesse >= 2`). Accordingly, `partecipanti` (consortium-aware) is primary, `numero_offerte_ammesse` corroborates, and `num_imprese_offerenti = 1` is demoted to a weak third signal.
3. **Sparse `numero_offerte_escluse` in 2024 PCP:** Populated on only **`1 / 417` (`0.2%`)** of Lombardia March 2024 competitive awards (`4.7%` nationwide in `2024_03`, vs. `50.6%` in pre-2024 SIMOG).
4. **Noisy `FLAG_URGENZA`:** Set to `'1'` on `229 / 245` Lombardia open tenders even when `MOTIVO_URGENZA = 'NON APPLICABILE'` (`221` rows). Urgency logic inspects `MOTIVO_URGENZA` text, not `FLAG_URGENZA = '1'`.
5. **Mislabeled `tipo_soggetto` and dirty CFs:** Large private suppliers occasionally appear with `tipo_soggetto = 'STAZIONE APPALTANTE'`; `21` Lombardia buyers use internal `CFAVCP-*` identifiers; leading `'0...` apostrophes appear on winner tax codes and are stripped at silver ingest.

---

## 7. PII Masking Policy (Sole Traders, Professionals & Free Text)

Natural persons appear in ANAC data not only under 16-character Codici Fiscali, but also under 11-digit VAT numbers (`tipo_soggetto = 'DITTA INDIVIDUALE'`, title-prefixed names, bare personal names), embedded inside malformed `OTHER`-class tax codes or `numero_gara`, and inside free-text tender descriptions (`oggetto_lotto`, `oggetto_gara`).

**Mandatory Silver-Layer Masking Rules (applied in-memory before writing DuckDB silver tables, Postgres seeds, API payloads, exports, or committed fixtures):**
1. **Natural-person supplier classification (`is_natural_person = true`):** Triggered if **any** of the following holds, and **propagated by normalized tax code across every supplier-side entity table** (`winners`, `participants`, `subcontracts`, `join_orphans`):
   - Exact 16-char CF (`^[A-Z0-9]{16}$`) **or** unanchored personal CF (including omocodia letters `[0-9LMNPQRSTUV]`) embedded anywhere in the tax code or name.
   - `tipo_soggetto = 'DITTA INDIVIDUALE'`.
   - Professional title prefix or mid-name title, abbreviated (`ING`, `ARCH`, `AVV`, `DOTT`, `DOTT.SSA`, `DR`, `DR.SSA`, `GEOM`, `GEOL`, `PER. IND.`, `RAG`, `PROF`, `AGR`) **or full-word** (`AVVOCATO`, `NOTAIO`, `INGEGNERE`, `ARCHITETTO`, `GEOMETRA`, `PERITO [INDUSTRIALE|AGRARIO|…]`, `DOTTORE/DOTTORESSA [COMMERCIALISTA|AGRONOMO|…]`, `PROFESSORE/PROFESSORESSA`, `RAGIONIERE`, `GEOLOGO`, `AGRONOMO`, `COMMERCIALISTA`, incl. feminine forms).
   - Bare 2–3 word pure-alphabetic 11-digit entity (or individual `STUDIO <name>`) lacking any corporate/institutional legal-form token (spot-check on 30 bare 2–3 word 11-digit winners showed `13/16` (`81%`) of pure-alpha names were real sole traders; over-masking is preferred over PII leaks and preserves joins via deterministic pseudonyms).
   - **Contracting authorities are exempt from name heuristics.** Buyers (`tenders.buyer_*`) are public bodies, so they are masked **only** on hard evidence (16-char CF key or an embedded personal CF in key/name), never by the bare-name or title rule (which previously masked 34 Lombardia authorities / 971 tenders such as `AUTOMOBILE CLUB …`, `PARCO …`, `CITTA DI …`). A CF that is a contracting authority in the snapshot is also exempt from the bare-name rule when it appears as a supplier.
2. **Stable pseudonymization & redaction:** Every natural-person entity key is replaced with `PERSON_<HMAC-SHA256(salt, cf_norm)[:10]>` and its name with **`[SOLE TRADER — REDACTED]`**.
3. **Persistent salt requirement:** Non-test builds **require** a persistent salt from `APPALTI_HMAC_SALT` or gitignored `.local/hmac_salt` (failing loudly if absent) so `PERSON_` keys stay stable across rebuilds. Ephemeral salts are permitted in unit tests only. The salt is **never** committed or shipped to Vercel; only already-masked data is seeded into Neon Postgres.
4. **Free-text scrubbing:** Embedded personal CFs and professional title+name mentions (abbreviated and full-word titles; a full-word title followed only by a function word or generic qualifier such as `PER`, `ESTERNO`, `INCARICATO` is left readable) in `oggetto_lotto`, `oggetto_gara`, `motivo_variante`, and `motivo_variante_raw` are replaced with `[CF — REDACTED]` / `[PROFESSIONISTA — REDACTED]` (and embedded CFs in `numero_gara` with `PERSON_<hmac[:10]>` to preserve `COUNT(DISTINCT numero_gara)`). Raw text never leaves the in-memory bronze connection.
5. **Automated leak tests:** `pytest` scans every `VARCHAR` column of every silver table and manifest for unanchored personal CFs, zero unmasked `DITTA INDIVIDUALE` rows, zero unmasked title-prefixed entity names, zero remaining free-text title+name mentions, and non-ephemeral salt provenance.
6. **Public-repo firm-naming policy:** Committed documentation (`DATA_CONTRACT.md`, `RED_FLAGS.md`, `PLAN.md`, `README.md`) cites **CIGs and neutral descriptions only** — never named private firms next to red flags. Internal named examples remain strictly in gitignored `.local/named_examples.md`.
