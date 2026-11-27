# RED_FLAGS.md — Procurement Integrity Indicators & Reference Fire Rates

> **Operational framing:** Every indicator below is an **objective competition, procedural, or execution triage cue** for RPCT / internal-audit review — never an allegation of wrongdoing. Committed examples list **CIG IDs and neutral descriptions only** (no named firms next to red flags; internal named notes live in gitignored `.local/named_examples.md`).  
> **Reference baseline:** Primary fire rates below are measured across **full-year 2024 Lombardia** (`cig_csv_2024_01.csv` … `cig_csv_2024_12.csv`, `76,485` non-health CIGs, `72,612` awarded, frozen Jan 2026 base). **March 2024** (`4,647` CIGs, `4,223` awarded) is retained alongside as the **`N = 1` regression fixture**.

---

## 1. Procedure-Type Partitioning & Deterministic Queue Ranking

Mixing direct awards with competitive procedures breaks bidder-count and bidding-window signals. Every tender belongs to one mutually exclusive cohort:

| Cohort | Rule | Full-Year 2024 (`N=12`) | Awarded (`N=12`) | March 2024 (`N=1`) | Active Indicators |
|---|---|---:|---:|---:|---|
| **`DIRECT_STANDALONE`** | `tipo_scelta_contraente = 'AFFIDAMENTO DIRETTO'`, `cig_accordo_quadro` empty, `modalita_realizzazione` NOT `%ACCORDO QUADRO%` / `%TRACCIABILITA%`, verified `settore = 'SETTORI ORDINARI'` (`0` exceptions across all `53,000` CIGs) | `53,000` (`69.3%`) | `52,997` | `2,574` | `D1` *(buyer pattern)*, `D2-A`, `D2-B`, `D3`, `E1` |
| **`DIRECT_OTHER`** | Framework call-offs, `SOLA TRACCIABILITA'`, and in-house direct awards | `14,804` (`19.4%`) | `13,681` | `1,439` | `E1` only *(exempt from Art. 50 caps & Art. 49 rotation bans)* |
| **`COMPETITIVE`** | All non-direct procedures (`2,859` `PROCEDURA APERTA`, `133` `PROCEDURA RISTRETTA`, plus negotiated/multi-phase/dialogue tenders) | `8,681` (`11.4%`) | `5,934` | `634` | `C1` *(base-rate attribute)*, `C2` *(hidden in UI)*, `C3` *(Open/Restricted only)*, `E1` |

### Deterministic Triage Queue Ordering (Co-Occurrence First)
Single-offer competitive tenders (`C1`, `47.5%` base rate), isolated near-cap direct awards (`D1`, `2.85%` base rate), same-supplier repeats within 30 days, and non-consecutive repeat suppliers (`D2` attributes) are weak in isolation. The queue orders tenders deterministically with zero opaque weights, counting **distinct indicator families** rather than rules so that correlated rules on the same evidence are not double-counted:
1. **`total_triage_signals` DESC** = number of **distinct primary indicator families** + `C1` bonus. Families: `BUYER_THRESHOLD` (`D1_BUYER_BUNCHING`), `BUYER_SUPPLIER_PAIR` (`D2A_SPLIT_VERIFIED_CPV`, `D2A_ROTATION_VERIFIED_CPV`, `D3_BUYER_SUPPLIER_CONCENTRATION` — D2 and D3 on the same buyer–supplier pair share evidence and count **once**), `PROCEDURE_TIMING` (`C3` Strong/Moderate, scored once per procedure). `+1` when a corroborated, non-structural `C1` single offer co-occurs with `>= 1` primary family (unresolved `SOURCE_CONFLICT` cases never earn the bonus). Maximum `4`. Isolated `C1` (`2,772` tenders) and all `D2` / `E1` attributes stay at `0` signals.
2. **`secondary_flag_count` DESC** (placeholder-CPV `D2B_SPLIT_CPV_UNAVAILABLE` / `D2B_REPEAT_CPV_UNAVAILABLE`, `C3` `WEAK` `25–29d` or decile-only procedures, and `E1` multi-variant execution cues).
3. **Contract value** (`COALESCE(importo_aggiudicazione, importo_lotto, 0)` DESC), then `cig` ASC.

**Full-year 2024 queue distribution (`76,485` tenders):** `0` tenders with `>= 3` signals, `55` with `2` signals (`43` featuring a corroborated `C1` co-occurring with a primary family), `1,295` with `1` signal (`1,350` with any primary signal; by family: `846` buyer–supplier pair, `382` buyer threshold, `134` procedure timing; `11` CIGs where same-pair D2 + D3 rules were collapsed into one family), `287` secondary-only, `2,772` isolated `C1`-only (kept at `0` signals), `9,209` repeat-supplier attribute CIGs, `22,815` `D2` `NOT_EVALUABLE` first-in-2024 awards (`19,385` D2-A + `3,430` D2-B), and `569` `SOURCE_CONFLICT_FALSE_SINGLE_BID` dismissal candidates. *Before the methodology fix (rule-count scoring, all-gap D2, decile-primary C3, primary E1): `7` / `144` / `3,070` tenders at `3` / `2` / `1` signals.*

---

## 2. Summary of Reference Fire Rates (Full-Year 2024 Primary + March 2024 `N=1` Fixture)

| ID | Indicator | UI Role | Full-Year 2024 (`N=12`, Primary Reference) | March 2024 (`N=1` Fixture) |
|---|---|---|---|---|
| **D1** | Near-Cap Direct Awards (Art. 50) | **Buyer-level pattern** *(+ CIG badge)* | **CIG base rate: `1,510 / 53,000` (`2.85%`)** (`1,065` in `[95%,100%)`, `238` over-cap); **Buyer pattern: `64 / 2,055` buyers (`382` CIGs)** `>= 3` awards, `>= 2` near-cap, `>= 10%` share (`>= 3.5×` base rate) | `78 / 2,574` (`3.03%`); `10` buyers (`21` CIGs) |
| **D2-SPLIT** | Concurrent Awards Summing to the Art. 50 Cap (Art. 14 c.6) | **Primary flag** (verified CPV3) / **secondary** (`CPV_UNAVAILABLE`) *(scored once per cluster; siblings = reference attribute)* | **D2-A CPV3: `108` flagged clusters → `105` lead CIGs** (`273` CIGs in flagged clusters, `€22.0M` summed) of `1,095` same-supplier clusters `<= 7d`; **D2-B: `92` clusters → `88` lead CIGs** (`292` CIGs, `€20.1M`) | D2-A `3` clusters / `3` leads; D2-B `8` / `8` |
| **D2-A** | Rotation — Outgoing Contractor Re-Awarded `> 30d` (Art. 49) | **Primary flag** *(`<= 7d` → D2-SPLIT; `8–30d` → neutral attribute; first-2024 = `NOT_EVALUABLE`)* | **Rotation: `548 / 14,908` (`3.68%`) of evaluable awards** (`1.60%` of all `34,293` `>= €5k`; `512` pairs; **`19,385` `NOT_EVALUABLE`**). Former `1,960` "consecutive" CIGs by gap: `1,064` `<= 7d`, `348` `8–30d`, `548` `> 30d`. Repeat attr: `5,570` CIGs (`16.24%`) | Rotation `0 / 100` eval (a single month has no `> 30d` gap); gaps `10` `<= 7d`, `1` `8–30d` |
| **D2-B** | Rotation `> 30d` — Placeholder CPV `99999999` | **Secondary flag** (`CPV_UNAVAILABLE`) | **Rotation: `58 / 13,887` (`0.42%`) of evaluable awards** (`0.33%` of all `17,317` `>= €5k`; `60` pairs; **`3,430` `NOT_EVALUABLE`**). Former `1,106` by gap: `911` `<= 7d`, `137` `8–30d`, `58` `> 30d`. Repeat attr: `3,639` CIGs (`21.01%`) | Rotation `0`; gaps `104` `<= 7d`, `14` `8–30d` |
| **D3** | Buyer–Supplier Concentration (Direct) | **Primary flag** | **`204 / 53,000` (`0.38%`)** CIGs; **`83 / 1,907` (`4.35%`)** buyers `>= 3` awards (`64 / 1,739` at `>= 5`) | `95 / 2,574` (`3.69%`); `34 / 276` buyers |
| **C1** | Single Offer Received *(flipped source of truth)* | **Base-rate attribute** *(co-occurrence signal)* | **`2,816 / 5,934` (`47.46%`)** (`2,824` consortium-aware `part_offers = 1` **minus `74` unresolved `SOURCE_CONFLICT`** where `n_amm >= 2`, + `66` `n_amm = 1` fallback): **`1,528`** `CORROBORATED`, **`1,278`** **`SINGLE_SOURCE`**, **`81`** `SOURCE_CONFLICT` (diagnostic badge only), `10` zero-admitted; **`569`** false `n_off = 1` calls prevented (`467` corroborated by `n_amm >= 2`) | `196 / 417` (`198` `part_offers = 1` − `2` conflicts; `69` corroborated, `53` false `n_off = 1` prevented) |
| **C2** | All-But-One Excluded (`numero_offerte_escluse`) | **Hidden from UI** *(offline only)* | **`0 / 5,934` (`0.00%`)** (`12 / 5,934 = 0.20%` non-null; `0` rows `>= 1`) | `0 / 417` (`0.00%`; `1 / 417` non-null) |
| **C3** | Short Bidding Window (Open/Restricted ONLY) | **Procedure-level** *(once per `(buyer, numero_gara)`)*: **primary** = Strong/Moderate; **secondary** = Weak or decile-only | **Above-EU procedures: `1,252` (`1,230` pos windows; `2,199` pos lots)**; **Below 30-day reference: `252 / 1,230` (`20.49%`)** — **`31` Strong (`< 15d`)**, **`103` Moderate (`15–24d`)**, **`118` Weak (`25–29d`)**; **primary `134`**, secondary `118`. Decile now stratified within above-EU, no-urgency procedures by (procedure, contract type), strata `>= 20`: `124` hits, **`0` decile-only** (was `192` hits / `115` below-EU decile-only primaries; primary union `250` → `134`) | Above-EU `122` (`119` pos procs); Below 30d ref `17` (`2` S / `7` M / `8` W); primary `9`; decile `15` (`3` decile-only secondary) |
| **E1** | Post-Award Variants | **Secondary execution cue** (`>= 2` variants) / **attribute** (1 variant) | **`495 / 76,485` (`0.65%`)** variant CIGs (`0.68%` of awarded), `541` variants: **`38` multi-variant secondary cues**, `457` single-variant attributes (was `495` primary flags) | `27 / 4,647`, `31` variants (`3` multi-variant) |

---

## 3. Direct-Award Indicators (`DIRECT_STANDALONE`)

<a id="rule-d1"></a>

### Flag D1 — Threshold Bunching Just Below Art. 50 Caps (Buyer-Level Pattern)
- **Legal basis:** **Art. 50, c. 1, lett. a) & b)** and **Art. 14** (*divieto di frazionamento artificioso*), D.Lgs. 36/2023. Statutory direct-award ceilings on estimated value (`importo_lotto`): **`€140,000`** (`SERVIZI` / `FORNITURE`) and **`€150,000`** (`LAVORI`).
- **Rule definition:**
  - CIG attribute `is_near_cap_90`: `importo_lotto` in `[0.90 × cap, cap)` (`HIGH` sub-band `[0.95 × cap, cap)`); separate `OVER_CAP_CHECK` for `importo_lotto >= cap` (`238` CIGs in 2024).
  - Buyer-level flag `D1_BUYER_BUNCHING`: buyer has `>= 3` standalone direct awards, `>= 2` near-cap awards, and `near_cap_share >= MAX(10%, 3 × regional_base_rate)`.
- **Full-year 2024 empirical €10k histogram (`53,000` standalone direct awards — textbook discontinuity at both statutory caps):**
  - `SERVIZI` (€140k cap): `€100–110k: 318` | `€110–120k: 264` | `€120–130k: 307` | **`€130–140k: 827`** | `€140–150k: 29`.
  - `FORNITURE` (€140k cap): `€100–110k: 103` | `€110–120k: 76` | `€120–130k: 92` | **`€130–140k: 217`** | `€140–150k: 7`.
  - `LAVORI` (€150k cap): `€120–130k: 142` | `€130–140k: 148` | **`€140–150k: 248`** | `€150–160k: 8`.
- **Neutral Example CIGs (11-digit entities only):**
  1. **`B0AE5B11F3`** — `LAVORI` | `€149,900.00` (`99.93%` of €150k cap) | Municipality — direct-award framework for building energy-efficiency works (one of two `€149,900` works frameworks issued by the same municipality on the same date).
  2. **`B0DE4045FA`** — `SERVIZI` | `€139,900.00` (`99.93%` of €140k cap) | Municipality — police operations-room and radio-system support.
  3. **`B0D6CF8862`** — `FORNITURE` | `€139,875.25` (`99.91%` of €140k cap) | Urban public-transit operator — metro/tramway rolling-stock spare parts (`CPV 34632000-6`).
- **Primary benign explanation:** Legitimate single-operator framework ceilings intentionally sized to the statutory direct-award maximum, or annual budget scoping designed to stay within fast-track direct procedures without artificially splitting an indivisible requirement.

---

<a id="rule-d2"></a>

### Flag D2 — Same-Supplier Direct Awards: D2-SPLIT (`<= 7d`) vs D2-ROTATION (`> 30d`)
- **Why two rules:** the former single "consecutive" rule mixed two different legal questions. On full-year 2024 D2-A data, `1,064 / 1,960` (`54%`) of "consecutive" re-awards came within `7` days of the previous award (`736` on the same day) — that is not an outgoing contractor being re-awarded a later contract, it is several concurrent orders. D2 now splits by the gap to the previous same-supplier award in the same buyer × category sequence:
  - **`<= 7` days → D2-SPLIT (Art. 14 c.6 + Art. 50 c.1):** chains of awards from one buyer to one supplier in one category, each `<= 7` days after the previous one (all values, incl. `< €5k`). **Flagged** when the cluster has `>= 2` distinct `numero_gara`, **every single award is below the Art. 50 direct-award cap** (`€140k` services/supplies, `€150k` works) **but the summed value reaches it**. Scored once on the cluster's largest award (`D2A_SPLIT_VERIFIED_CPV` primary / `D2B_SPLIT_CPV_UNAVAILABLE` secondary); siblings carry `D2_SPLIT_CLUSTER_REF`. Clusters below the cap stay as attributes.
  - **`8–30` days → neutral transition (`SAME_SUPPLIER_8_30D`, `D2_SHORT_GAP_REPEAT_ATTR`):** neither concurrent nor a clear succession. Recorded as an attribute with the gap in evidence, **never escalated, never silently dropped**.
  - **`> 30` days → D2-ROTATION (Art. 49):** the outgoing contractor of the previous award in the category receives the next `>= €5,000` award (`D2A_ROTATION_VERIFIED_CPV` primary / `D2B_REPEAT_CPV_UNAVAILABLE` secondary).
- **Legal basis:** **Art. 49, D.Lgs. 36/2023** (*principio di rotazione*; c. 6 exempts the `< €5,000` award itself, `1,390` CIGs in 2024, NOT the `>= €5,000` award that follows it); **Art. 14 c.6** (no artificial splitting to avoid thresholds) with the **Art. 50 c.1** direct-award caps.
- **Sequence definition (unchanged):** Order **all** `DIRECT_STANDALONE` procedures (including `< €5,000`, collapsed by `gara_id = COALESCE(NULLIF(numero_gara, ''), cig)`) chronologically within `(buyer_key, category)`; apply `importo_lotto >= €5,000` to the **current** award only. The first 2024 procedure in each buyer × category has no predecessor in the snapshot and is **`NOT_EVALUABLE`** (never shown as clean).
  - **D2-A (verified 3-digit CPV group):** D2-ROTATION **`548 / 14,908` (`3.68%`)** of evaluable `>= €5k` awards (`1.60%` of all `34,293`; `512` pairs; `19,385` `NOT_EVALUABLE`). D2-SPLIT **`108` flagged clusters / `105` lead CIGs** (`273` CIGs, `€22.0M` summed) out of `1,095` same-supplier clusters `<= 7d`. `348` CIGs in the `8–30d` band. Sensitivity at 2-digit CPV division (all gaps): `1,903` CIGs.
  - **D2-B (`CPV_UNAVAILABLE`, by `oggetto_principale_contratto`):** D2-ROTATION **`58 / 13,887` (`0.42%`)**; D2-SPLIT **`92` clusters / `88` lead CIGs** (`292` CIGs, `€20.1M`); `137` CIGs `8–30d`. Secondary cues requiring object-text verification.
  - **Repeat-supplier attribute (context only):** non-consecutive repeats (`>= 2` distinct `numero_gara` in the year, same buyer + category) remain `has_repeat_supplier_attr` (`5,570` D2-A / `3,639` D2-B CIGs).
- **Neutral Example CIGs (11-digit entities only):**
  1. **D2-ROTATION `B2C49920C1` → `B43688596D`** — Provincial authority → single electrical-works contractor | CPV group `453` | re-awarded `86` days later (`€140.0k`).
  2. **D2-ROTATION `B34302CB44` → `B4CA86F9F0`** — Municipality → single district-heating supplier | CPV group `093` | re-awarded `70` days later (`€139.9k`).
  3. **D2-SPLIT `B2A8DA16A0` + `B3351DC601`** — Municipality → one works contractor, nursery-school refurbishment | CPV group `454` | two awards `3` days apart at `€146.0k` each, summed `€292.1k` vs `€150k` works cap.
  4. **D2-SPLIT `B4406E39BE` + `B4544F549C`** — Large municipality → one IT vendor, application maintenance | CPV group `720` | two awards `6` days apart at `€139.0k` each, summed `€278.0k` vs `€140k` cap.
  5. **Benign D2-SPLIT pattern `B40EB7A515` (+2 same-day awards)** — Small municipality, *somma urgenza* landslide works | CPV group `452` | three `€100k` emergency awards, summed `€300k`: typical of documented emergency procedures (Art. 140), which the dossier should confirm.
  - *The three D2 examples documented before this fix (`B0E4A65255`, `B0C41B0EDA`, `B1093B12E9`) were `<= 7d` / `8–30d` repeats, not rotations; they now appear as a split-cluster reference and a neutral transition.*
- **Primary benign explanation:** D2-ROTATION — motivated derogation under Art. 49 c.4 (market structure, OEM exclusivity), distinct value bands (Art. 49 c.3), or distinct sub-categories within a 3-digit CPV group. D2-SPLIT — separately foreseeable needs (different sites or lots), emergency procedures, or an annual programme recorded as separate CIGs.

---

<a id="rule-d3"></a>

### Flag D3 — Buyer–Supplier Concentration Share (Direct Awards)
- **Legal basis:** Supports **Art. 49** (rotation) and **Arts. 1–3** (market access / competition), D.Lgs. 36/2023.
- **Rule definition:** Within `DIRECT_STANDALONE` (`importo_lotto > 0`, split evenly across multi-winner rows), flag `(buyer_key, supplier_key)` when buyer has `>= 3` awards, pair has `>= 2` awards, `spend_share >= 50%`, and `pair_spend >= €20,000`. Over 12 months, single-month lumpiness disappears and D3 narrows sharply to **`83 / 1,907` (`4.35%`)** eligible buyers (`64 / 1,739` at `>= 5` awards) covering **`204 / 53,000` (`0.38%`)** CIGs.
- **Neutral Example CIGs (11-digit entities only):**
  1. **`B0B5FF1439` / `B0BA952219`** — Municipal multi-utility → single elevator-maintenance vendor | two `€139,000` lots co-occurring with buyer-level D1.
  2. **`B0A173C246` / `B0A15C2A54` / `B0A1287FDC`** — Municipal energy company → single CRM/software vendor | `3` direct awards totaling `€181.8k`.
  3. **`B0A22A7E65` / `B09E9C6E47` / `B0A223D6EE`** — Municipality → single traffic-services vendor | three `€50,000` lots (`€150.0k`).
- **Primary benign explanation:** Small contracting authorities with low annual direct-award volume (e.g., 3–6 contracts/year) naturally exhibit high concentration when a single essential IT, energy, or infrastructure maintenance vendor accounts for most of their annual budget.

---

## 4. Competitive-Procedure Indicators (`COMPETITIVE`)

<a id="rule-c1"></a>

### Flag C1 — Single Offer Received (Flipped Source of Truth; Base-Rate Attribute)
- **Legal basis:** **Arts. 1 & 3**, **Arts. 70–76** D.Lgs. 36/2023; EU Single Market Scoreboard single-bidder indicator.
- **Empirical justification for flipping the source of truth (validated on both March and full-year 2024):**
  - Full-year 2024 (`5,934` awarded competitive CIGs): `num_imprese_offerenti >= 2` agrees with `partecipanti` (`>= 2` CFs) in **`2,030 / 2,074` (`97.9%`)** (March: `139 / 140 = 99.3%`).
  - Conversely, `num_imprese_offerenti = 1` (`2,260` CIGs full-year) is overruled by consortium-aware `partecipanti >= 2` in **`569` CIGs (`25.2%` full-year; `53 / 128 = 41.4%` in March)**, and **`467` of those `569`** (`51 / 53` in March) also have `numero_offerte_ammesse >= 2`.
- **Rule definition (flipped hierarchy):**
  1. **Primary:** Consortium-aware `part_offer_count = 1` from `partecipanti` (`DATA_CONTRACT.md §4.1`).
  2. **Corroborating (and fallback if `partecipanti` NULL):** `numero_offerte_ammesse = 1`.
  3. **Weak third signal:** `num_imprese_offerenti = 1` — never triggers C1 when contradicted; emits `SOURCE_CONFLICT_FALSE_SINGLE_BID` for analyst dismissal.
  4. **Mandatory provenance badges:** `CORROBORATED` (`1,528`), `SINGLE_SOURCE` (`1,278` — no corroborating `n_amm`), `SOURCE_CONFLICT` (`81`), `ZERO_ADMITTED_ANOMALY` (`10`), `SOURCE_CONFLICT_FALSE_SINGLE_BID` (`569`).
  5. **Unresolved `SOURCE_CONFLICT` is not a single offer:** when `part_offer_count = 1` is contradicted by `numero_offerte_ammesse >= 2` (`74` CIGs) the attribute is withheld, a `C1_SOURCE_CONFLICT_UNRESOLVED` diagnostic badge is shown, and no co-occurrence bonus is granted.
  6. **Structural single-bid tags (`149` tagged in 2024):** `PROJECT_FINANCE_PROMOTER` (`7`, Art. 193 / 183), `SOLE_SOURCE_EXCLUSIVITY` (`59`, Art. 76 / 63), `CONTINUITY_EXTENSION` (`83`).
- **Neutral Example CIGs (11-digit entities only):**
  1. **`B0C9796197`** *(`CORROBORATED` single offer: `part_offers=1 / n_amm=1`)* — `PROCEDURA APERTA` | Lot `€22.43M` / Award `€12.43M` | Large municipality — extraurban holiday-home management services (`CPV 75124000-1`).
  2. **`B0B73B972A`** *(`CORROBORATED` single offer, 0% discount, PNRR-tagged)* — `PROCEDURA APERTA` | Lot/Award `€3.20M` | Provincial authority — smart water-meter framework (`CPV 38550000-5`).
  3. **`B0D35C06FD`** *(demo **dismissal** case — `SOURCE_CONFLICT_FALSE_SINGLE_BID`: `n_off=1` overruled by `part_offers=7` & `n_amm=7`)* — `PROCEDURA APERTA` | Lot `€11.05M` / Award `€9.34M` | Urban transit operator — vertical-transport maintenance Lot 1 (demonstrates tool stopping a false single-bid escalation).
- **Primary benign explanation:** Thin specialized regional markets (social cooperatives, waste treatment, rail/utility equipment), high mandatory SOA/technical-capacity requirements or tight base-price margins (*prezzario*), Art. 76 technical exclusivity, or Art. 193 promoter right of first refusal.

---

<a id="rule-c2"></a>

### Flag C2 — All-But-One Excluded (`numero_offerte_escluse` — Hidden in UI)
- **Legal basis:** **Arts. 94–98**, **Art. 101**, and **Art. 110**, D.Lgs. 36/2023.
- **Rule definition:** Awarded `COMPETITIVE` CIGs with `numero_offerte_escluse >= 1 AND numero_offerte_ammesse = 1`. Evaluated offline only (`show_in_ui = false`). Across all **`5,934`** full-year 2024 Lombardia competitive awards, `numero_offerte_escluse` is non-null on only **`12` (`0.20%`)** and **`>= 1` on `0` (`0.00%`)** — confirming hiding C2 from the UI. Naive `n_off > n_amm` inference is forbidden because multi-firm RTIs/frameworks confound it (e.g., `B0AD952C72`, `B06D5A188A`).
- **Primary benign explanation:** Mandatory automatic exclusions under Arts. 94–95 (expired DURC/tax arrears, missing bid bond, non-compliant mandatory technical specs, or failed Art. 110 anomaly justification).

---

<a id="rule-c3"></a>

### Flag C3 — Short Bidding Window (`PROCEDURA APERTA` & `PROCEDURA RISTRETTA` ONLY, Procedure-Level)
- **Legal basis & scoring unit:** **Arts. 14 & 71–72**, D.Lgs. 36/2023 & **Reg. UE 2023/2495** (`€5.538M` works; `€221k` ordinary sub-central services/supplies; `€443k` special sectors). Because bidding windows are procedure-level attributes and multi-lot procedures aggregate toward EU thresholds (Art. 14), **C3 is scored ONCE per procedure keyed on `(buyer_key, COALESCE(NULLIF(numero_gara, ''), cig))`** (preventing both multi-lot duplication — e.g. a 14-lot procedure puts 1 item in the queue, not 14 — and cross-buyer collisions where 5 `numero_gara` strings are reused by distinct buyers). The EU threshold is evaluated on **`GREATEST(importo_complessivo_gara, importo_lotto)`**, and all lot CIGs are listed in `evidence_json` (sibling lots receive a non-escalating `C3_PROCEDURE_LOT_REF` reference attribute). For the **`4`** procedures whose lots have differing positive windows, C3 evaluates the **shortest** positive window and records `[window_days_min, window_days_max]`. Negotiated procedures without prior publication (`12–15d` normal) are **strictly excluded**.
- **Tiered below-30-day reference (never worded as "breach"):** Because the legal clock starts at TED notice transmission and ANAC `data_pubblicazione` can lag transmission by 1–5 days, below-30-day above-EU procedures (with no structured acceleration/urgency excuse) are classified into three explicit evidence tiers:
  - **`STRONG` (`< 15d`, primary flag):** Below even the reduced 15-day minimum — **`31 / 1,230` (`2.52%`) procedures** (`30` Open, `1` Restricted; spanning `67` lots).
  - **`MODERATE` (`15–24d`, primary flag):** Lawful only with a Prior Indicative Notice or motivated urgency not visible in structured PCP fields — **`103 / 1,230` (`8.37%`) procedures** (`94` Open, `9` Restricted; spanning `166` lots).
  - **`WEAK` (`25–29d`, secondary flag):** Within plausible transmission-to-publication date lag — **`118 / 1,230` (`9.59%`) procedures** (`117` Open, `1` Restricted; spanning `151` lots).
- **Full-year 2024 measured procedure-level rates (`1,936` Open/Restricted procedures [`2,992` lots]: `1,813` Open, `123` Restricted; `1,740` positive-window procedures, `117` `<= 0d` anomaly procedures; `1,252` above-EU total / `1,230` positive above-EU procedures [`2,199` lots]):**
  - **C3 Below 30-day reference (`< 30d` across all 3 tiers):** **`252 / 1,230` (`20.49%`) procedures** (`31` Strong + `103` Moderate + `118` Weak; `384` total lots).
  - **C3-Decile (secondary cue only):** computed **only within comparable procedures** — above-EU, no structured urgency/acceleration, stratified by (procedure type, contract type), strata `>= 20` procedures (Open: `p10` `26.2d` supplies / `21.4d` works / `24.0d` services; Restricted strata too small). `124` procedures `<= p10`, **`0` decile-only** (all are already Strong/Moderate/Weak). **Primary C3 = Strong + Moderate = `134` procedures** (was `250`, of which `115` were below-EU decile-only hits); secondary = `118` Weak.
- **Neutral Example CIGs (above-EU `PROCEDURA APERTA`, `MOTIVO_URGENZA = non applicabile`, `FLAG_PROC_ACCELERATA = 0`, 11-digit entities only):**
  1. **`B0ACFF0E40`** — **`13 days` (`STRONG` tier, 1-lot procedure)** (`2024-03-07 → 2024-03-20`) | `SERVIZI` `€2.14M` | Inter-municipal waste utility — liquid digestate treatment — **featured co-occurrence (`C3 + C1`)**.
  2. **`B0F885D7BB`** — **`19 days` (`MODERATE` tier, lead CIG of 3-lot procedure)** (`2024-03-27 → 2024-04-15`) | `FORNITURE` Lot `€292.5k` / Procedure `€427.5k` | Municipal catering company — gluten-free school food supplies — **co-occurrence (`C3 + C1`)**.
  3. **`B06D5A188A`** — **`23 days` (`MODERATE` tier, 1-lot procedure)** (`2024-03-13 → 2024-04-05`) | `LAVORI` `€14.13M` | Municipal engineering/water utility — BIM executive design & civil works (`2` RTI offers).
- **Primary benign explanation:** Transmission-to-publication date lag between EU TED dispatch and ANAC PCP `data_pubblicazione` (explaining `WEAK` `25–29d` cases), lawful Art. 71 c. 2 reduction to 15 days following a Prior Indicative Notice (*avviso di preinformazione*), or motivated urgency recorded in the tender dossier but left `'NON APPLICABILE'` in structured PCP fields.

---

## 5. Execution Indicator (All Cohorts, Frozen Jan 2026 Base)

<a id="rule-e1"></a>

### Flag E1 — Post-Award Contract Variants (`varianti_csv.csv`, as-of `2026-01-21`)
- **Legal basis:** **Art. 120, D.Lgs. 36/2023** (and **Art. 106, D.Lgs. 50/2016** for legacy framework call-offs).
- **Rule definition:** Distinct variants joined strictly on **`(cig, id_aggiudicazione)`**, showing count and normalized `motivo_variante` only. **No cost-overrun flag exists in MVP** (`varianti_csv.csv` lacks monetary columns; value deltas require Fine Contratto / Quadro Economico datasets).
- **UI role:** a single variant is common and usually routine, so it is an **attribute** (`E1_SINGLE_VARIANT_ATTR`); **two or more variants** are a **secondary execution cue** (`E1_POST_AWARD_VARIANT`) that raises `secondary_flag_count` but never `total_triage_signals`.
- **Full-year 2024 measured rate:** **`495 / 76,485` (`0.65%`)** (`495 / 72,612 = 0.68%` awarded), **`541` total variants**: **`38` multi-variant (`>= 2`) secondary cues**, `457` single-variant attributes.
- **Neutral Example CIGs (11-digit entities only):**
  1. **`A0549F0EC7`** — **`3` variants** | `€8.50M` (framework call-off, PNRR-tagged) | Large municipality — secondary-school demolition/remediation; reasons cite unforeseen asbestos/MMVF post-evacuation + complementary works.
  2. **`B0FABE3856`** — **`2` variants** | `PROCEDURA APERTA` Lot `€1.00M` / Award `€366.6k` | Regional water utility — pumping-station maintenance (2-firm RTI); reason: *price revision / options*.
  3. **`B108B9B6B0`** — **`2` variants** | `PROCEDURA NEGOZIATA SENZA PREVIA PUBBLICAZIONE` Lot `€747.8k` / Award `€540.6k` | Provincial capital municipality — summer childcare services; reason: *supplementary services not in initial contract*.
- **Primary benign explanation:** Legitimate unforeseen physical/site conditions during civil works (e.g., asbestos remediation in `A0549F0EC7`), mandatory statutory price-revision clauses under Art. 60 D.Lgs. 36/2023 or DL 50/2022, or pre-priced options budgeted into the initial tender ceiling.
