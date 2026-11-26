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
Single-offer competitive tenders (`C1`, `48.7%` base rate), isolated near-cap direct awards (`D1`, `2.85%` base rate), and non-consecutive repeat suppliers (`D2` repeat attribute) are weak in isolation. The queue orders tenders deterministically with zero opaque weights:
1. **`total_triage_signals` DESC** = `(primary CIG/procedure flags: C3 Strong/Moderate/Decile [scored once per procedure], E1)` + `(primary buyer/pair flags: D1_BUYER_BUNCHING, D2A_ROTATION_VERIFIED_CPV [consecutive], D3_CONCENTRATION)` + `(+1 co-occurrence when non-structural C1 coincides with >=1 primary flag)`. Isolated `C1` (`2,797` tenders) and non-consecutive repeat suppliers (`D2_REPEAT_SUPPLIER_ATTR`) stay at `0` signals and do not flood the queue.
2. **`secondary_flag_count` DESC** (`D2B_REPEAT_CPV_UNAVAILABLE` consecutive placeholder CPV, and `C3` `WEAK` `25–29d` below-30-day reference procedures within plausible publication lag).
3. **Contract value** (`COALESCE(importo_aggiudicazione, importo_lotto, 0)` DESC), then `cig` ASC.

**Full-year 2024 queue distribution (`76,485` tenders):** `7` tenders with `>= 3` signals, `144` with `2` signals (`88` featuring `C1` co-occurring with a primary flag), `3,070` with `1` signal, `1,188` secondary-only (`D2-B` consecutive or `C3` weak `25–29d`), `2,797` isolated `C1`-only (kept at `0` signals), `9,228` repeat-supplier attribute CIGs, `22,815` `D2` `NOT_EVALUABLE` first-in-2024 awards (`19,385` D2-A + `3,430` D2-B), and `569` `SOURCE_CONFLICT_FALSE_SINGLE_BID` dismissal candidates.

---

## 2. Summary of Reference Fire Rates (Full-Year 2024 Primary + March 2024 `N=1` Fixture)

| ID | Indicator | UI Role | Full-Year 2024 (`N=12`, Primary Reference) | March 2024 (`N=1` Fixture) |
|---|---|---|---|---|
| **D1** | Near-Cap Direct Awards (Art. 50) | **Buyer-level pattern** *(+ CIG badge)* | **CIG base rate: `1,510 / 53,000` (`2.85%`)** (`1,065` in `[95%,100%)`, `238` over-cap); **Buyer pattern: `64 / 2,055` buyers (`382` CIGs)** `>= 3` awards, `>= 2` near-cap, `>= 10%` share (`>= 3.5×` base rate) | `78 / 2,574` (`3.03%`); `10` buyers (`21` CIGs) |
| **D2-A** | Consecutive Rotation — Verified 3-Digit CPV (Art. 49) | **Primary flag** *(repeat = attribute; first-2024 = `NOT_EVALUABLE`)* | **Consecutive: `1,960 / 14,908` (`13.15%`) of evaluable awards** (`5.72%` of all `34,293` `>= €5k`; **`19,385` `NOT_EVALUABLE`** with no prior 2024 award in buyer × CPV3; `1,555` pairs; `1,390` CIGs `< €5k` exempt but retained in sequence). Repeat attr: `5,579` CIGs (`16.27%`) | Consecutive `11 / 100` (`11.00%`) eval (`2.52%` of `437`; `337` `NOT_EVALUABLE`) |
| **D2-B** | Consecutive Direct — Placeholder CPV `99999999` | **Secondary flag** (`CPV_UNAVAILABLE`) | **Consecutive: `1,106 / 13,887` (`7.96%`) of evaluable awards** (`6.39%` of all `17,317` `>= €5k`; **`3,430` `NOT_EVALUABLE`**; `900` pairs, by `oggetto_principale_contratto`). Repeat attr: `3,649` CIGs (`21.07%`) | Consecutive `118 / 1,109` (`10.64%`) eval (`5.77%` of `2,044`; `935` `NOT_EVALUABLE`) |
| **D3** | Buyer–Supplier Concentration (Direct) | **Primary flag** | **`204 / 53,000` (`0.38%`)** CIGs; **`83 / 1,907` (`4.35%`)** buyers `>= 3` awards (`64 / 1,739` at `>= 5`) | `95 / 2,574` (`3.69%`); `34 / 276` buyers |
| **C1** | Single Offer Received *(flipped source of truth)* | **Base-rate attribute** *(co-occurrence signal)* | **`2,890 / 5,934` (`48.70%`)** (`2,824` consortium-aware `part_offers = 1` + `66` `n_amm = 1` fallback): **`1,528`** `CORROBORATED`, **`1,278`** **`SINGLE_SOURCE`**, **`81`** `SOURCE_CONFLICT`, `10` zero-admitted; **`569`** false `n_off = 1` calls prevented (`467` corroborated by `n_amm >= 2`) | `200 / 417` (`198` `part_offers = 1`, `69` corroborated, `124` `SINGLE_SOURCE`, `53` false `n_off = 1` prevented) |
| **C2** | All-But-One Excluded (`numero_offerte_escluse`) | **Hidden from UI** *(offline only)* | **`0 / 5,934` (`0.00%`)** (`12 / 5,934 = 0.20%` non-null; `0` rows `>= 1`) | `0 / 417` (`0.00%`; `1 / 417` non-null) |
| **C3** | Short Bidding Window (Open/Restricted ONLY) | **Procedure-level flag** *(once per `(buyer, numero_gara)`)* | **Above-EU procedures: `1,252` (`1,230` pos windows; `2,199` pos lots)**; **Below 30-day reference: `252 / 1,230` (`20.49%`) procedures** — **`31` Strong (`< 15d`)**, **`103` Moderate (`15–24d`)**, **`118` Weak (`25–29d`)** (`4` mixed-window procs use shortest & log range); **Decile (`<= p10`, Open `19d` / Restr `6d`): `192 / 1,740` (`11.03%`) procedures**; primary union **`250`** / all-tiers union **`368`** procedures | Above-EU `122` (`119` pos procs); Below 30d ref `17` (`2` Strong / `7` Mod / `8` Weak); Decile `15 / 132` (`11.36%`, `p10 = 23d`) |
| **E1** | Post-Award Variants | **Execution flag** | **`495 / 76,485` (`0.65%`)** (`495 / 72,612 = 0.68%` awarded), `541` variants (`38` multi-variant CIGs) | `27 / 4,647` (`0.58%`), `31` variants (`3` multi-variant) |

---

## 3. Direct-Award Indicators (`DIRECT_STANDALONE`)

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

### Flag D2 — Consecutive Direct Awards / Rotation Check (Art. 49)
- **Legal basis:** **Art. 49, D.Lgs. 36/2023** (*principio di rotazione* — prohibits re-awarding to the *outgoing contractor* in two **consecutive** awards within the same commodity/service/works category); **Art. 49, c. 6** explicitly permits derogation for a direct award **under `€5,000`** itself (`1,390` CIGs exempt in 2024), NOT for the `>= €5,000` award that follows it.
- **Rule definition:** Order **all** `DIRECT_STANDALONE` procedures (including `< €5,000` awards, collapsed by `gara_id = COALESCE(NULLIF(numero_gara, ''), cig)`) chronologically (`COALESCE(data_pubblicazione, data_aggiudicazione_definitiva)` ASC, `cig` ASC) within `(buyer_key, category)`. Apply the `importo_lotto >= €5,000` check to the **current** award only (so `X → Y(<€5k) → X` is rotated, while `X(<€5k) → X(>=€5k)` is flagged, and `X(>=€5k) → X(<€5k)` is `EXEMPT_LT_5K`). Because 2023 awards are outside the 2024 snapshot, the first 2024 procedure in each buyer × category has no prior predecessor and receives explicit status **`NOT_EVALUABLE`** (never shown as clean in the UI):
  - **D2-A (Verified CPV — 3-digit CPV group `LEFT(cod_cpv, 3)`):** **`1,960 / 14,908` (`13.15%`)** of evaluable `>= €5k` awards (**`5.72%`** of all `34,293` `>= €5k`; **`19,385` `NOT_EVALUABLE`**), across **`1,555` pairs** (sensitivity at 2-digit CPV division: `1,903` / `5.55%` of all `>= €5k`).
  - **D2-B (`CPV_UNAVAILABLE` — by `oggetto_principale_contratto`):** **`1,106 / 13,887` (`7.96%`)** of evaluable `>= €5k` awards (**`6.39%`** of all `17,317` `>= €5k`; **`3,430` `NOT_EVALUABLE`**), across **`900` pairs** (secondary cue requiring object-text verification).
  - **Repeat-supplier attribute (context only, NOT a flag):** Non-consecutive repeat awards (`>= 2` distinct `numero_gara` in the year within the same buyer + category) are surfaced as `has_repeat_supplier_attr` (`5,579` D2-A CIGs / `16.27%`; `3,649` D2-B CIGs / `21.07%`) without inflating `total_triage_signals`.
- **Neutral Example CIGs (D2-A consecutive 3-digit CPV, 11-digit entities only):**
  1. **`B0E49E8B2B` → `B0E4A65255`** — Urban public-transit operator → single rolling-stock supplier | CPV group `346` | consecutive direct awards (`€95.0k` re-award).
  2. **`B0C4089B6A` → `B0C41B0EDA`** — Municipality → single energy supplier | CPV group `093` (electricity/heating) | consecutive direct awards (`€80.3k` re-award).
  3. **`B0B1561C4C` → `B1093B12E9`** — Municipal multi-service company → single insurance intermediary | CPV group `665` (insurance services) | consecutive direct awards (`€18.2k` re-award).
- **Primary benign explanation:** Motivated derogation under Art. 49, c. 4 due to market structure and lack of effective alternatives (e.g., proprietary OEM rolling-stock parts), distinct value bands established by internal buyer regulations (Art. 49, c. 3), or distinct sub-categories within a 3-digit CPV group.

---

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
  5. **Structural single-bid tags (`151` tagged in 2024):** `PROJECT_FINANCE_PROMOTER` (`7`, Art. 193 / 183), `SOLE_SOURCE_EXCLUSIVITY` (`60`, Art. 76 / 63), `CONTINUITY_EXTENSION` (`84`).
- **Neutral Example CIGs (11-digit entities only):**
  1. **`B0C9796197`** *(`CORROBORATED` single offer: `part_offers=1 / n_amm=1`)* — `PROCEDURA APERTA` | Lot `€22.43M` / Award `€12.43M` | Large municipality — extraurban holiday-home management services (`CPV 75124000-1`).
  2. **`B0B73B972A`** *(`CORROBORATED` single offer, 0% discount, PNRR-tagged)* — `PROCEDURA APERTA` | Lot/Award `€3.20M` | Provincial authority — smart water-meter framework (`CPV 38550000-5`).
  3. **`B0D35C06FD`** *(demo **dismissal** case — `SOURCE_CONFLICT_FALSE_SINGLE_BID`: `n_off=1` overruled by `part_offers=7` & `n_amm=7`)* — `PROCEDURA APERTA` | Lot `€11.05M` / Award `€9.34M` | Urban transit operator — vertical-transport maintenance Lot 1 (demonstrates tool stopping a false single-bid escalation).
- **Primary benign explanation:** Thin specialized regional markets (social cooperatives, waste treatment, rail/utility equipment), high mandatory SOA/technical-capacity requirements or tight base-price margins (*prezzario*), Art. 76 technical exclusivity, or Art. 193 promoter right of first refusal.

---

### Flag C2 — All-But-One Excluded (`numero_offerte_escluse` — Hidden in UI)
- **Legal basis:** **Arts. 94–98**, **Art. 101**, and **Art. 110**, D.Lgs. 36/2023.
- **Rule definition:** Awarded `COMPETITIVE` CIGs with `numero_offerte_escluse >= 1 AND numero_offerte_ammesse = 1`. Evaluated offline only (`show_in_ui = false`). Across all **`5,934`** full-year 2024 Lombardia competitive awards, `numero_offerte_escluse` is non-null on only **`12` (`0.20%`)** and **`>= 1` on `0` (`0.00%`)** — confirming hiding C2 from the UI. Naive `n_off > n_amm` inference is forbidden because multi-firm RTIs/frameworks confound it (e.g., `B0AD952C72`, `B06D5A188A`).
- **Primary benign explanation:** Mandatory automatic exclusions under Arts. 94–95 (expired DURC/tax arrears, missing bid bond, non-compliant mandatory technical specs, or failed Art. 110 anomaly justification).

---

### Flag C3 — Short Bidding Window (`PROCEDURA APERTA` & `PROCEDURA RISTRETTA` ONLY, Procedure-Level)
- **Legal basis & scoring unit:** **Arts. 14 & 71–72**, D.Lgs. 36/2023 & **Reg. UE 2023/2495** (`€5.538M` works; `€221k` ordinary sub-central services/supplies; `€443k` special sectors). Because bidding windows are procedure-level attributes and multi-lot procedures aggregate toward EU thresholds (Art. 14), **C3 is scored ONCE per procedure keyed on `(buyer_key, COALESCE(NULLIF(numero_gara, ''), cig))`** (preventing both multi-lot duplication — e.g. a 14-lot procedure puts 1 item in the queue, not 14 — and cross-buyer collisions where 5 `numero_gara` strings are reused by distinct buyers). The EU threshold is evaluated on **`GREATEST(importo_complessivo_gara, importo_lotto)`**, and all lot CIGs are listed in `evidence_json` (sibling lots receive a non-escalating `C3_PROCEDURE_LOT_REF` reference attribute). For the **`4`** procedures whose lots have differing positive windows, C3 evaluates the **shortest** positive window and records `[window_days_min, window_days_max]`. Negotiated procedures without prior publication (`12–15d` normal) are **strictly excluded**.
- **Tiered below-30-day reference (never worded as "breach"):** Because the legal clock starts at TED notice transmission and ANAC `data_pubblicazione` can lag transmission by 1–5 days, below-30-day above-EU procedures (with no structured acceleration/urgency excuse) are classified into three explicit evidence tiers:
  - **`STRONG` (`< 15d`, primary flag):** Below even the reduced 15-day minimum — **`31 / 1,230` (`2.52%`) procedures** (`30` Open, `1` Restricted; spanning `67` lots).
  - **`MODERATE` (`15–24d`, primary flag):** Lawful only with a Prior Indicative Notice or motivated urgency not visible in structured PCP fields — **`103 / 1,230` (`8.37%`) procedures** (`94` Open, `9` Restricted; spanning `166` lots).
  - **`WEAK` (`25–29d`, secondary flag):** Within plausible transmission-to-publication date lag — **`118 / 1,230` (`9.59%`) procedures** (`117` Open, `1` Restricted; spanning `151` lots).
- **Full-year 2024 measured procedure-level rates (`1,936` Open/Restricted procedures [`2,992` lots]: `1,813` Open, `123` Restricted; `1,740` positive-window procedures, `117` `<= 0d` anomaly procedures; `1,252` above-EU total / `1,230` positive above-EU procedures [`2,199` lots]):**
  - **C3 Below 30-day reference (`< 30d` across all 3 tiers):** **`252 / 1,230` (`20.49%`) procedures** (`31` Strong + `103` Moderate + `118` Weak; `384` total lots).
  - **C3-Decile (`<= p10` across procedures, primary flag: `p10 = 19.0d` Open [median `33.0d`], `6.0d` Restricted [median `18.0d`]): `192 / 1,740` (`11.03%`) procedures**. Primary union: **`250`** procedures; all-tiers union: **`368`** procedures.
- **Neutral Example CIGs (above-EU `PROCEDURA APERTA`, `MOTIVO_URGENZA = non applicabile`, `FLAG_PROC_ACCELERATA = 0`, 11-digit entities only):**
  1. **`B0ACFF0E40`** — **`13 days` (`STRONG` tier, 1-lot procedure)** (`2024-03-07 → 2024-03-20`) | `SERVIZI` `€2.14M` | Inter-municipal waste utility — liquid digestate treatment — **featured co-occurrence (`C3 + C1`)**.
  2. **`B0F885D7BB`** — **`19 days` (`MODERATE` tier, lead CIG of 3-lot procedure)** (`2024-03-27 → 2024-04-15`) | `FORNITURE` Lot `€292.5k` / Procedure `€427.5k` | Municipal catering company — gluten-free school food supplies — **co-occurrence (`C3 + C1`)**.
  3. **`B06D5A188A`** — **`23 days` (`MODERATE` tier, 1-lot procedure)** (`2024-03-13 → 2024-04-05`) | `LAVORI` `€14.13M` | Municipal engineering/water utility — BIM executive design & civil works (`2` RTI offers).
- **Primary benign explanation:** Transmission-to-publication date lag between EU TED dispatch and ANAC PCP `data_pubblicazione` (explaining `WEAK` `25–29d` cases), lawful Art. 71 c. 2 reduction to 15 days following a Prior Indicative Notice (*avviso di preinformazione*), or motivated urgency recorded in the tender dossier but left `'NON APPLICABILE'` in structured PCP fields.

---

## 5. Execution Indicator (All Cohorts, Frozen Jan 2026 Base)

### Flag E1 — Post-Award Contract Variants (`varianti_csv.csv`, as-of `2026-01-21`)
- **Legal basis:** **Art. 120, D.Lgs. 36/2023** (and **Art. 106, D.Lgs. 50/2016** for legacy framework call-offs).
- **Rule definition:** Distinct variants joined strictly on **`(cig, id_aggiudicazione)`**, showing count and normalized `motivo_variante` only. **No cost-overrun flag exists in MVP** (`varianti_csv.csv` lacks monetary columns; value deltas require Fine Contratto / Quadro Economico datasets).
- **Full-year 2024 measured rate:** **`495 / 76,485` (`0.65%`)** (`495 / 72,612 = 0.68%` awarded), **`541` total variants**, **`38` multi-variant (`>= 2`) CIGs**.
- **Neutral Example CIGs (11-digit entities only):**
  1. **`A0549F0EC7`** — **`3` variants** | `€8.50M` (framework call-off, PNRR-tagged) | Large municipality — secondary-school demolition/remediation; reasons cite unforeseen asbestos/MMVF post-evacuation + complementary works.
  2. **`B0FABE3856`** — **`2` variants** | `PROCEDURA APERTA` Lot `€1.00M` / Award `€366.6k` | Regional water utility — pumping-station maintenance (2-firm RTI); reason: *price revision / options*.
  3. **`B108B9B6B0`** — **`2` variants** | `PROCEDURA NEGOZIATA SENZA PREVIA PUBBLICAZIONE` Lot `€747.8k` / Award `€540.6k` | Provincial capital municipality — summer childcare services; reason: *supplementary services not in initial contract*.
- **Primary benign explanation:** Legitimate unforeseen physical/site conditions during civil works (e.g., asbestos remediation in `A0549F0EC7`), mandatory statutory price-revision clauses under Art. 60 D.Lgs. 36/2023 or DL 50/2022, or pre-priced options budgeted into the initial tender ceiling.
