# RED_FLAGS.md — Procurement Integrity Indicators & Reference Fire Rates

> **Operational framing:** Every indicator below is an **objective competition, procedural, or execution triage cue** for RPCT / internal-audit review — never an allegation of wrongdoing. Committed examples list **CIG IDs and neutral descriptions only** (no named firms next to red flags; internal named notes live in gitignored `.local/named_examples.md`).  
> **Reference baseline:** Numbers below are measured on the **March 2024 `N = 1` regression fixture** (`SEZIONE REGIONALE LOMBARDIA`, `4,647` non-health CIGs, frozen Jan 2026 base). In **M3**, every fire rate will be recomputed across **all 12 months of 2024** (`cig_csv_2024_01.csv` … `cig_csv_2024_12.csv`) and promoted to the primary reference table here, while retaining March 2024 as the regression baseline.

---

## 1. Procedure-Type Partitioning & Queue Ranking

Mixing direct awards with competitive procedures breaks bidder-count and bidding-window signals. Every tender is assigned to one mutually exclusive cohort:

| Cohort | Rule | March 2024 Lombardia (`N=1`) | Awarded | Active Indicators |
|---|---|---:|---:|---|
| **`DIRECT_STANDALONE`** | `tipo_scelta_contraente = 'AFFIDAMENTO DIRETTO'`, `cig_accordo_quadro` empty, `modalita_realizzazione` NOT `%ACCORDO QUADRO%` / `%TRACCIABILITA%`, verified `settore = 'SETTORI ORDINARI'` | `2,574` (`55.4%`) | `2,574` | `D1` *(buyer pattern)*, `D2-A`, `D2-B`, `D3`, `E1` |
| **`DIRECT_OTHER`** | Framework call-offs (`1,286`), `SOLA TRACCIABILITA'` (`145`), in-house (`8`) | `1,439` (`31.0%`) | `1,232` | `E1` only *(exempt from Art. 50 direct caps & Art. 49 repeat-call-off bans)* |
| **`COMPETITIVE`** | All non-direct procedures (`PROCEDURA APERTA` `245`, `NEGOZIATA SENZA PREVIA PUBBLICAZIONE` `183`, `ALTRA PROCEDURA` `160`, `DI GARA` `15`, `NEGOZIATA SETTORI SPECIALI` `14`, `COMPETITIVA CON NEGOZIAZIONE` `5`, `CONFRONTO COMPETITIVO` `4`, `DIALOGO` `3`, `RISTRETTA` `2`, `ND P1_19` `2`, `PARTENARIATO` `1`) | `634` (`13.6%`) | `417` | `C1` *(base-rate attribute)*, `C2` *(hidden in UI)*, `C3` *(Open/Restricted only)*, `E1` |

### Deterministic Triage Queue Ordering (Co-Occurrence First)
Single-offer competitive tenders (`C1`, `~45–48%` base rate) and single near-cap direct awards (`D1`, `3.0%` regional base rate) are **weak in isolation**. The triage queue therefore does **not** use opaque weighted risk scores; it orders tenders deterministically by:
1. **`total_independent_flags`** = `(independent flags firing on this CIG)` + `(independent flags firing on its buyer–supplier pair or buyer pattern)` — e.g., `B0ACFF0E40` ranks near the top because it combines a `13-day` above-EU open window (`C3`) with a corroborated single offer (`C1` attribute), while `B0B5FF1439` combines buyer-level near-cap bunching (`D1` buyer pattern), direct-award concentration (`D3`), and repeat awards (`D2`).
2. **Contract value** (`COALESCE(importo_aggiudicazione, importo_lotto)` descending) as the deterministic tie-breaker.
3. **`C1` is displayed as an attribute badge**, contributing to co-occurrence context rather than triggering a standalone high-priority alert. **`C2` is evaluated offline and hidden in the UI** (`0` fires on 2024 data).

---

## 2. Summary of Measured Fire Rates (March 2024 `N = 1` Baseline — 12-Month Full-Year Added in M3)

| ID | Indicator | UI Role | Cohort / Denominator | March 2024 Fire Rate | Notes |
|---|---|---|---|---|---|
| **D1** | Near-Cap Direct Awards (Art. 50) | **Buyer-level pattern** *(+ CIG badge)* | `DIRECT_STANDALONE` (`2,574` CIGs; `838` buyers) | **CIG base rate: `78 / 2,574` (`3.0%`)** (`52` in `[95%, 100%)`); **Buyer pattern: `10` buyers** (`21` CIGs) with `>= 3` awards, `>= 2` near-cap, `>= 10%` share (`>= 3.3×` base rate) | Sharp bunching spike right below €140k (services/supplies) and €150k (works); `0` in bin immediately above cap |
| **D2-A** | Rotation — Verified CPV (Art. 49) | **Primary flag** | `DIRECT_STANDALONE` `>= €5k`, real CPV (`437`) | **`41 / 437` (`9.4%`)** across **`19`** buyer–supplier–CPV pairs | Excludes `< €5k` derogation (`93` CIGs) and same-`numero_gara` multi-lot awards |
| **D2-B** | Repeat Direct — Placeholder CPV `99999999` | **Secondary flag** (`CPV_UNAVAILABLE`) | `DIRECT_STANDALONE` `>= €5k`, CPV `99999999` (`2,044`) | **`284 / 2,044` (`13.9%`)** across **`126`** pairs (same `oggetto_principale_contratto`) | Requires object-text verification because `81.7%` of direct awards carry placeholder CPV `99999999` |
| **D3** | Buyer–Supplier Concentration (Direct) | **Primary flag** | `DIRECT_STANDALONE` (`2,574` CIGs; `276` buyers with `>= 3` awards) | **`95 / 2,574` (`3.7%`)** CIGs; **`34 / 276` (`12.3%`)** eligible buyers (`4.1%` all buyers) | Buyer `>= 3` awards, pair `>= 2` awards, `>= 50%` spend share, pair spend `>= €20k` |
| **C1** | Single Offer Received *(flipped source of truth)* | **Base-rate attribute** *(co-occurrence signal)* | Awarded `COMPETITIVE` (`417`) | **`198 / 417` (`47.5%`)** via consortium-aware `partecipanti = 1`: **`69`** corroborated (`n_amm = 1`), **`124`** **`SINGLE_SOURCE`** (`n_amm` NULL), **`4`** `SOURCE_CONFLICT` (`n_amm >= 2`), `1` (`n_amm = 0`); +`2` `n_amm = 1` when `part` NULL | `num_imprese_offerenti = 1` demoted to weak 3rd signal (`53 / 128 = 41.4%` contradicted by consortium-aware `partecipanti >= 2`, `51` also have `n_amm >= 2`) |
| **C2** | All-But-One Excluded (`numero_offerte_escluse`) | **Hidden from UI** *(evaluated offline)* | Awarded `COMPETITIVE` (`417`) | **`0 / 417` (`0.0%`)** (`1 / 417` non-null) | `SPARSE_PCP_FIELD` in 2024 PCP (`1` firing row nationwide in `2024_03`); no naive `n_off > n_amm` inference |
| **C3** | Short Bidding Window (Open/Restricted ONLY) | **Primary flag** | Positive-window `PROCEDURA APERTA` / `RISTRETTA` (`235`; `152` above EU threshold) | **`15 / 152` (`9.9%`)** above EU `< 30d` legal floor (`2 / 152` `< 15d`); **`25 / 235` (`10.6%`)** `<= p10` (`28d`) | Negotiated procedures (`12–15d` normal) strictly excluded |
| **E1** | Post-Award Variants | **Execution flag** | All slice CIGs (`4,647`; `4,223` awarded) | **`27 / 4,647` (`0.58%`)** (`27 / 4,223 = 0.64%` awarded); `3` CIGs with `>= 2` variants | Count + `motivo_variante` only; **no cost-overrun flag** (no amount fields) |

---

## 3. Direct-Award Indicators (`DIRECT_STANDALONE`)

### Flag D1 — Threshold Bunching Just Below Art. 50 Caps (Surfaced as Buyer-Level Pattern)
- **Legal basis:** **Art. 50, c. 1, lett. a) & b)** and **Art. 14** (*divieto di frazionamento artificioso*), D.Lgs. 36/2023. Statutory direct-award ceilings on estimated value (`importo_lotto`): **`€140,000`** for `SERVIZI` and `FORNITURE`; **`€150,000`** for `LAVORI`.
- **Rule definition:**
  - **CIG-level attribute (`near_cap`):** `proc_bucket = 'DIRECT_STANDALONE'` AND `importo_lotto` in `[0.90 × cap, cap)` (`HIGH` band `[0.95 × cap, cap)`). Separate audit tag `OVER_CAP_CHECK` for `importo_lotto >= cap` (`11` CIGs in March 2024).
  - **Buyer-level triage pattern (`D1_BUYER_BUNCHING`):** Because a single award near €140k/€150k is weak evidence on its own, D1 elevates to a triage flag when a buyer has **`>= 3` standalone direct awards**, **`>= 2` near-cap awards**, and a **near-cap share `>= 10%`** (over `3×` the `3.0%` March 2024 regional base rate; ratio recalculated dynamically against the full-year regional base rate in M3).
- **Measured March 2024 rates:**
  - CIG base rate `[90%, 100%)`: **`78 / 2,574` (`3.0%`)** (`SERVIZI` `54 / 1,763 = 3.1%`, `FORNITURE` `10 / 596 = 1.7%`, `LAVORI` `14 / 215 = 6.5%`); `[95%, 100%)`: **`52 / 2,574` (`2.0%`)**.
  - Histogram spike (`€10k` bins): `SERVIZI` `€110–120k: 18`, `€120–130k: 17`, **`€130–140k: 44`**, `€140–150k: 0`; `LAVORI` `€120–130k: 3`, `€130–140k: 4`, **`€140–150k: 12`**, `€150–160k: 0`.
  - Buyer-level pattern: **`10 / 838` buyers** (`21` near-cap CIGs) exceed `>= 3` awards, `>= 2` near-cap, `>= 10%` near-cap share (`14` buyers have `>= 2` near-cap awards overall).
- **Neutral Example CIGs (March 2024, 11-digit corporate/public entities only):**
  1. **`B0AE5B11F3`** — `LAVORI` | `€149,900.00` (`99.93%` of €150k cap) | Municipality — direct-award framework for building energy-efficiency works (one of two `€149,900` works frameworks issued by the same municipality on the same date).
  2. **`B0DE4045FA`** — `SERVIZI` | `€139,900.00` (`99.93%` of €140k cap) | Municipality — police operations-room and radio-system support.
  3. **`B0D6CF8862`** — `FORNITURE` | `€139,875.25` (`99.91%` of €140k cap) | Urban public-transit operator — metro/tramway rolling-stock spare parts (`CPV 34632000-6`).
- **Primary benign explanation:** Legitimate single-operator framework ceilings intentionally sized to the statutory direct-award maximum, or annual budget scoping designed to stay within fast-track direct procedures without artificially splitting a single indivisible requirement.

---

### Flag D2 — Repeated Direct Awards / Rotation Check (Art. 49)
- **Legal basis:** **Art. 49, D.Lgs. 36/2023** (*principio di rotazione*): restricts consecutive direct awards to the incumbent contractor in the same product/service category and value band. **Art. 49, c. 6** explicitly permits derogation for awards **under `€5,000`**.
- **Rule definition:** Within `DIRECT_STANDALONE` with **`importo_lotto >= €5,000`** (`93` CIGs `< €5,000` are exempt), require **`>= 2` distinct `numero_gara`** (excluding simultaneous multi-lot awards within one `numero_gara`) for the same `(buyer_cf, supplier_key)`:
  - **D2-A (Verified CPV):** `cod_cpv IS NOT NULL AND cod_cpv <> '99999999'`, grouped by `(buyer_cf, supplier_key, LEFT(cod_cpv, 2))`.
  - **D2-B (`CPV_UNAVAILABLE`):** `cod_cpv = '99999999'` or NULL (`81.7%` of standalone direct awards), grouped by `(buyer_cf, supplier_key, oggetto_principale_contratto)`. Surfaced as a secondary cue requiring object-text verification.
- **Measured March 2024 rates:**
  - **D2-A (Verified CPV):** **`41 / 437` (`9.4%`)** across **`19`** buyer–supplier–CPV pairs.
  - **D2-B (`CPV_UNAVAILABLE`):** **`284 / 2,044` (`13.9%`)** across **`126`** pairs.
- **Neutral Example CIGs (D2-A verified CPV, 11-digit entities only):**
  1. **`B0D6CF8862` / `B0E49E8B2B` / `B0E4A65255` / `B0D743B67B`** — Urban public-transit operator → single rolling-stock supplier | CPV div `34` | `4` distinct direct awards totaling `€366,858.07`.
  2. **`B0C3F9848B` / `B0C4089B6A` / `B0C41B0EDA`** — Municipality → single energy supplier | CPV div `09` (electricity/heating) | `3` distinct direct awards totaling `€281,147.54`.
  3. **`B0B1561C4C` / `B1093B12E9`** — Municipal multi-service company → single insurance intermediary | CPV div `66` (insurance services) | `2` distinct direct awards totaling `€97,430.85`.
- **Primary benign explanation:** Motivated derogation under Art. 49, c. 4 due to market structure and lack of effective alternatives (e.g., proprietary OEM rolling-stock parts), different value bands established by internal buyer regulations (Art. 49, c. 3), or genuinely distinct sub-categories grouped under one broad 2-digit CPV division (e.g., separate insurance lines or distinct municipal utility meters).

---

### Flag D3 — Buyer–Supplier Concentration Share (Direct Awards)
- **Legal basis:** Supports **Art. 49** (rotation) and **Arts. 1–3** (market access / competition), D.Lgs. 36/2023, capturing single-supplier dominance across a buyer's standalone direct-award spend even when CPVs are `99999999` or span divisions.
- **Rule definition:** Within `DIRECT_STANDALONE` (`importo_lotto > 0`, split evenly across winners if `>1` winner), flag `(buyer_cf, supplier_key)` when: buyer has **`>= 3` awarded standalone direct awards**, pair has **`>= 2` awards**, supplier receives **`>= 50%`** of that buyer's standalone direct-award spend, and cumulative pair spend is **`>= €20,000`**. *(Sensitivity at buyer `>= 5` awards: `17 / 128` buyers = `13.3%`, `56` CIGs.)*
- **Measured March 2024 rate:** **`95 / 2,574` (`3.7%`)** CIGs; **`34 / 276` (`12.3%`)** eligible buyers (`34 / 838 = 4.1%` all active buyers).
- **Neutral Example CIGs (11-digit entities only):**
  1. **`B0B5FF1439` / `B0BA952219`** — Municipal multi-utility → single elevator-maintenance vendor | `2 / 3` awards, **`95.5%`** spend share (`€278,000 / €291,200`; both lots at `€139,000`, also co-occurring with buyer-level D1).
  2. **`B0A173C246` / `B0A15C2A54` / `B0A1287FDC`** — Municipal energy company → single CRM/software vendor | `3 / 5` awards, **`88.1%`** spend share (`€181,820.04 / €206,370.04`).
  3. **`B0A22A7E65` / `B09E9C6E47` / `B0A223D6EE`** — Municipality → single traffic-services vendor | `3 / 4` awards, **`92.6%`** spend share (`€150,000 / €162,000`; three `€50,000` lots).
- **Primary benign explanation:** Short 1-month window creates mechanical concentration whenever a small contracting authority issues only 3–5 awards in a single month; recomputing over all 12 months of 2024 in M3 distinguishes genuine annual capture from single-month lumpiness.

---

## 4. Competitive-Procedure Indicators (`COMPETITIVE`)

### Flag C1 — Single Offer Received (Flipped Source of Truth; Displayed as Base-Rate Attribute)
- **Legal basis:** **Arts. 1 & 3** (result and market access), **Arts. 70–76** D.Lgs. 36/2023; EU Single Market Scoreboard single-bidder indicator.
- **Why the source of truth was flipped (March 2024 empirical cross-check on `417` Lombardia competitive awards):**
  - `num_imprese_offerenti >= 2` agrees with `partecipanti` (`>= 2` CFs) in **`139 / 140` (`99.3%`)**.
  - `num_imprese_offerenti = 1` is contradicted by `partecipanti` (`>= 2` firms) in **`60 / 128` (`46.9%`)**. Even after collapsing consortium secondary roles (`MANDANTE`, `CONSORZIAT%`, `IMPRESA AUSILIARIA`, etc.), **`53 / 128` (`41.4%`)** still have `>= 2` independent offers, and **`51` of those `53`** also have `numero_offerte_ammesse >= 2`.
- **Rule definition (flipped hierarchy):**
  1. **Primary signal:** Consortium-aware offer count from `partecipanti` (`part_offer_count = 1`, defined in `DATA_CONTRACT.md §4.1`).
  2. **Corroborating signal:** `numero_offerte_ammesse = 1` (also used as fallback if `partecipanti` has no rows for the CIG).
  3. **Weak third signal:** `num_imprese_offerenti = 1` — **never** triggers C1 when contradicted by `part_offer_count >= 2` or `numero_offerte_ammesse >= 2`; instead emits a **`SOURCE_CONFLICT_FALSE_SINGLE_BID`** diagnostic badge so analysts can immediately dismiss false single-bid claims.
  4. **Mandatory provenance badges:**
     - **`CORROBORATED`:** `part_offer_count = 1` AND `numero_offerte_ammesse = 1`.
     - **`SINGLE_SOURCE`:** `part_offer_count = 1` AND `numero_offerte_ammesse IS NULL` (`124` cases in March 2024, including the `122` where both `n_off` and `n_amm` are NULL).
     - **`SOURCE_CONFLICT`:** `part_offer_count` and `numero_offerte_ammesse` disagree on single-offer status (`4` cases `part_offer_count = 1` vs. `n_amm >= 2`; `3` cases `part_offer_count >= 2` vs. `n_amm = 1`), or `num_imprese_offerenti = 1` is contradicted by `part_offer_count >= 2` (`53` cases).
  5. **Structural single-bid annotation:** Automatically tags `PROJECT_FINANCE_PROMOTER` (Art. 193 / *finanza di progetto* / *diritto di prelazione*), `SOLE_SOURCE_EXCLUSIVITY` (Art. 76 / *infungibilità* / *diritti di esclusiva*), and `CONTINUITY_EXTENSION` (*proroga* / *rinnovo* / *ripetizione*).
- **Measured March 2024 rates (`n = 417` awarded competitive CIGs):**
  - **Primary (`part_offer_count = 1`):** **`198 / 417` (`47.5%`)** — comprising **`69`** `CORROBORATED`, **`124`** `SINGLE_SOURCE`, **`4`** `SOURCE_CONFLICT` (`n_amm >= 2`), and `1` (`n_amm = 0`).
  - **Fallback (`part_offer_count IS NULL AND n_amm = 1`):** `2` CIGs (`0` where only `n_off = 1`; `14` all-NULL).
  - **Prevented false single-bid calls (`n_off = 1` overruled by `part_offer_count >= 2`):** **`53`** CIGs (`51` doubly confirmed by `n_amm >= 2`).
- **Neutral Example CIGs (11-digit entities only):**
  1. **`B0C9796197`** *(`CORROBORATED` single offer: `part_offers=1 / n_amm=1`)* — `PROCEDURA APERTA` | Lot `€22.43M` / Award `€12.43M` | Large municipality — extraurban holiday-home management services (`CPV 75124000-1`).
  2. **`B0B73B972A`** *(`CORROBORATED` single offer, 0% discount, PNRR-tagged)* — `PROCEDURA APERTA` | Lot/Award `€3.20M` | Provincial authority — smart water-meter framework (`CPV 38550000-5`).
  3. **`B0D35C06FD`** *(demo **dismissal** case — `SOURCE_CONFLICT_FALSE_SINGLE_BID`: `n_off=1` overruled by `part_offers=7` & `n_amm=7`)* — `PROCEDURA APERTA` | Lot `€11.05M` / Award `€9.34M` | Urban transit operator — vertical-transport maintenance Lot 1 (demonstrates tool stopping a false single-bid escalation).
- **Primary benign explanation:** Thin specialized regional markets (social cooperatives, waste treatment, rail/utility systems), strict mandatory SOA/technical-capacity thresholds or tight base-price margins (*prezzario*), Art. 76 technical exclusivity, or Art. 193 promoter right of first refusal.

---

### Flag C2 — All-But-One Excluded (`numero_offerte_escluse` — Hidden in UI)
- **Legal basis:** **Arts. 94–98** (exclusion grounds), **Art. 101** (*soccorso istruttorio*), and **Art. 110** (abnormally low offers), D.Lgs. 36/2023.
- **Rule definition:** Awarded `COMPETITIVE` CIGs where `numero_offerte_escluse >= 1 AND numero_offerte_ammesse = 1`. Evaluated in the offline engine, **hidden in the MVP UI (`show_in_ui = false`)** because `numero_offerte_escluse` is 99.8% NULL in 2024 PCP data. Do **not** infer exclusions from `num_imprese_offerenti > numero_offerte_ammesse` (empirically confounded by multi-firm RTIs and multi-operator frameworks, e.g. `B0AD952C72` and `B06D5A188A`).
- **Measured March 2024 rate:** **`0 / 417` (`0.0%`)** (`1 / 417` non-null: `B0ECD6F55D = 0`; only `1` firing row nationwide in `2024_03`, `B0DE0DA98A` in Piemonte).
- **Primary benign explanation:** Mandatory automatic disqualifications under Arts. 94–95 (expired DURC/tax arrears, missing bid bond, non-compliant mandatory technical specs, or failed Art. 110 anomaly review).

---

### Flag C3 — Short Bidding Window (`PROCEDURA APERTA` & `PROCEDURA RISTRETTA` ONLY)
- **Legal basis:** **Art. 71** (`PROCEDURA APERTA`) and **Art. 72** (`PROCEDURA RISTRETTA`), D.Lgs. 36/2023, with 2024–2025 EU thresholds (**Reg. UE 2023/2495**: `€5,538,000` works; `€221,000` sub-central ordinary services/supplies; `€443,000` special sectors). Above-EU electronic open tenders require a **`30-day`** minimum (`15 days` only with Prior Indicative Notice or duly motivated urgency/acceleration). Negotiated procedures without prior publication (`12–15d` normal) are **strictly excluded**.
- **Rule definition:** Strictly `PROCEDURA APERTA` and `PROCEDURA RISTRETTA` with `window_days = DATEDIFF('day', data_pubblicazione, data_scadenza_offerta) > 0` (`<= 0` routed to `DATE_ANOMALY`):
  - **C3-Statutory (Above EU):** `window_days < 30` without valid acceleration/urgency (`FLAG_PROC_ACCELERATA <> '1'` AND `UPPER(COALESCE(MOTIVO_URGENZA, '')) IN ('', 'NON APPLICABILE')`).
  - **C3-Decile (Within procedure type):** `window_days <= p10` (`p10 = 28.0d` on March 2024 Lombardia `PROCEDURA APERTA`, `n = 235`; recomputed on full-year 2024 in M3).
- **Measured March 2024 rates (`235` positive open tenders; `152` above EU):**
  - **C3-Statutory (Above EU `< 30d`):** **`15 / 152` (`9.9%`)** (`2 / 152 = 1.3%` below `15d`).
  - **C3-Decile (`<= 28d`):** **`25 / 235` (`10.6%`)**.
- **Neutral Example CIGs (above-EU `PROCEDURA APERTA`, `MOTIVO_URGENZA = non applicabile`, `FLAG_PROC_ACCELERATA = 0`, 11-digit entities only):**
  1. **`B0ACFF0E40`** — **`13 days`** (`2024-03-07 → 2024-03-20`) | `SERVIZI` `€2.14M` | Inter-municipal waste utility — liquid digestate treatment — **featured co-occurrence: short window + corroborated single offer (`C3 + C1`)**.
  2. **`B0F885D7BB`** — **`19 days`** (`2024-03-27 → 2024-04-15`) | `FORNITURE` `€292.5k` | Municipal catering company — gluten-free school food supplies — **co-occurrence: short window + corroborated single offer (`C3 + C1`)**.
  3. **`B06D5A188A`** — **`23 days`** (`2024-03-13 → 2024-04-05`) | `LAVORI` `€14.13M` | Municipal engineering/water utility — BIM executive design & civil works (`2` RTI offers).
- **Primary benign explanation:** Dispatch lag between EU TED publication and ANAC PCP `data_pubblicazione` registration, lawful Art. 71 c. 2 reduction to 15 days following a Prior Indicative Notice (*avviso di preinformazione*), or motivated Art. 71 c. 3 urgency documented in the tender file but left `'NON APPLICABILE'` in structured PCP fields.

---

## 5. Execution Indicator (All Cohorts, Frozen Jan 2026 Base)

### Flag E1 — Post-Award Contract Variants (`varianti_csv.csv`, as-of `2026-01-21`)
- **Legal basis:** **Art. 120, D.Lgs. 36/2023** (and **Art. 106, D.Lgs. 50/2016** for legacy framework call-offs).
- **Rule definition:** Count distinct variants joined on **`(cig, id_aggiudicazione)`** (`>= 1` informational; `>= 2` elevated multi-variant flag) and display normalized `motivo_variante`. **No cost-overrun flag exists in the MVP** (`varianti_csv.csv` contains no amount fields; value deltas require Fine Contratto / Quadro Economico datasets).
- **Measured March 2024 rate:** **`27 / 4,647` (`0.58%`)** of slice CIGs (**`27 / 4,223 = 0.64%`** of awarded CIGs), `31` total variants (`3` CIGs with `>= 2` variants).
- **Neutral Example CIGs (11-digit entities only):**
  1. **`A0549F0EC7`** — **`3` variants** | `€8.50M` (framework call-off, PNRR-tagged) | Large municipality — secondary-school demolition/remediation; reasons cite unforeseen asbestos/MMVF discovered post-evacuation + complementary external works.
  2. **`B0FABE3856`** — **`2` variants** | `PROCEDURA APERTA` Lot `€1.00M` / Award `€366.6k` | Regional water utility — pumping-station maintenance (2-firm RTI); reason: *price revision / options*.
  3. **`B108B9B6B0`** — **`2` variants** | `PROCEDURA NEGOZIATA SENZA PREVIA PUBBLICAZIONE` Lot `€747.8k` / Award `€540.6k` | Provincial capital municipality — summer childcare services; reason: *supplementary services not in initial contract*.
- **Primary benign explanation:** Legitimate unforeseen physical/site conditions during civil works (such as asbestos remediation in `A0549F0EC7`), mandatory statutory price-revision clauses under Art. 60 D.Lgs. 36/2023 or DL 50/2022, or pre-priced contract options budgeted into the original tender ceiling.
