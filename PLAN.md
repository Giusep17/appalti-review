# PLAN.md — Appalti Review (ANAC Procurement Integrity Triage Workbench)

**Project goal:** Build and publicly deploy an auditable **Public-Procurement Integrity Triage Workbench** over **full-year 2024 Lombardia non-health ANAC BDNCP tenders** (`CC BY-SA 4.0`, ANAC-only, frozen Jan 2026 analytic base), enabling an RPCT / procurement audit analyst to triage co-occurring red flags, inspect source conflicts and data lineage, record consequential review dispositions, and verify every calculation against open public data.

**Budget summary:**
- **Spent (Completed):** `~4.0h` — 8-check native BDNCP gate, broadened health-filter recount, Lombardia competitive-volume selection, flipped C1 & buyer-level D1 calibration, and specification docs (`DATA_CONTRACT.md`, `RED_FLAGS.md`, `PLAN.md`).
- **Remaining Build + Deploy Budget:** **`36.0 hours`** across 7 milestones (`40.0h` total).

---

## 1. Architecture (Zero Python at Runtime — Mantis Web Stack)

```
~/Downloads/anac_test/ (local gitignored CSVs: 12 × cig_csv_2024_MM + Jan 2026 base + Oct/Nov lineage)
        │
        ▼  OFFLINE PIPELINE (Python 3.13 + DuckDB — never deployed to runtime)
           • pipeline/build_snapshot.py: strict N-month CSV ingest, broadened CIG-level health filter,
             (cig, id_aggiudicazione) joins, HMAC-SHA256 PII masking, SETTORI ORDINARI assertion,
             snapshot_manifest.json (as-of dates + per-month counts)
           • pipeline/lineage_demo.py: parent-base date guard, regeneration log, counts-only Oct/Nov diff
           • pipeline/evaluate_rules.py: flipped consortium-aware C1 (+SINGLE_SOURCE / SOURCE_CONFLICT),
             buyer-level D1, D2-A/B, D3, C2 (offline-only), C3, E1, co-occurrence queue ranking,
             structured evidence JSON
           • pipeline/seed_postgres.py: idempotent loader into Neon Postgres (curated masked tables only)
        │
        ▼  PRODUCTION DATABASE (Neon Postgres)
           • Read-only analytic tables (tenders, awards, winners, buyer_patterns, flags,
             snapshot_manifest, lineage_summary) — zero unmasked 16-char PII
           • Transactional writeback tables (review_cases, append-only review_events)
        │
        ▼  DEPLOYED WEB APP (Vercel — Next.js App Router + TypeScript + Prisma + Zod)
           • Public site: read-only triage workbench, evidence drawer, buyer patterns, lineage panel
           • Analyst writeback: gated behind shared reviewer passcode OR per-session sandbox cookie
             (NEW → UNDER_REVIEW → DISMISSED_BENIGN | REQUEST_DOCS | ESCALATE_AUDIT,
              validated via Zod reason codes + append-only audit log + PII-safe CSV export)
```

---

## 2. Milestones & Remaining Hours (`36.0h`)

| Milestone | Hours | Scope & Deliverables | Verification / Definition of Done |
|---|---:|---|---|
| **M1 — Offline N-Month Ingest Pipeline (Python + DuckDB)** | **7.0h** | Scaffold `pipeline/` (`pyproject.toml`, DuckDB bronze→silver builder `build_snapshot.py`): glob `cig_csv_YYYY_MM.csv` (`N = 1` March regression fixture AND `N = 12` full-year 2024), strict per-file `escape` settings & `MANIFEST.tsv` verification, filename-vs-`anno/mese` consistency check, broadened CIG-level health filter, `(cig, id_aggiudicazione)` joins with orphan quarantine, consortium-aware `part_offer_count`, HMAC-SHA256 PII masking (`PERSON_<hmac[:10]>` + `[SOLE TRADER — REDACTED]`), and `snapshot_manifest.json` with per-month counts. | Builds March 2024 (`N=1`) and full-year 2024 (`N=12`) Lombardia snapshots cleanly; `pytest` verifies exact March counts (`4,647` CIGs / `4,223` awarded), `settore = 'SETTORI ORDINARI'` on `DIRECT_STANDALONE`, orphan quarantine, and **zero 16-char CF leakage**. |
| **M2 — Lineage Demo: Parent-Base Guard & Counts-Only Diff** | **2.5h** | Implement isolated `pipeline/lineage_demo.py`: parse `partecipanti_csv_logCsv.csv`, enforce **`parent_base_date` guard** (refuse delta whose `data` != loaded base `data`), extract same-name regeneration log (`26 / 97` resources; `20261101` 4-pass shrink), classify Feb–Sep gap orphans by prefix, compute **counts-only** `replace_by_cig_assumed` vs. `union` summary, and record Nov `cup_csv` provenance. | `pytest` proves: (1) mismatched-base delta (`12-02-2024` against `15-01-2026`) raises `ParentBaseMismatchError`; (2) `20261101` 4-version log captured; (3) exact `21,656` Oct∩Nov counts-only summary serialized to JSON. |
| **M3 — Rule Engine, Full-Year 2024 Recompute & Postgres Seeder** | **6.5h** | Implement `pipeline/evaluate_rules.py` (flipped consortium-aware `C1` as attribute + `SINGLE_SOURCE` / `SOURCE_CONFLICT` + structural tags, buyer-level `D1`, `D2-A/B`, `D3`, `C2` offline-only, `C3` Open/Restricted only, `E1`, deterministic co-occurrence queue ranking + evidence JSON) and `pipeline/seed_postgres.py`. Run on March 2024 (`N=1` regression) and **all 12 months of 2024**; update `RED_FLAGS.md` with full-year 2024 reference fire rates. | March 2024 regression assertions pass to exact integer parity (`D1=78`, `D2-A=41`, `D3=95`, `C1_part=198`, `C1_false_noff1=53`, `C2=0`, `C3=15/25`, `E1=27`); full-year 2024 rates computed and recorded; idempotent Postgres seed verified locally. |
| **M4 — Next.js + Prisma + Zod Backend & Writeback API** | **6.0h** | Initialize Next.js (App Router, TypeScript) + Prisma schema (curated Lombardia tables + `review_cases` / append-only `review_events`) + Zod-validated Route Handlers (`/api/queue`, `/api/tenders/[cig]`, `/api/buyers`, `/api/lineage`, `/api/reviews`, `/api/export.csv`). Enforce read-only default on public traffic; unlock writeback via reviewer passcode header or isolated per-session sandbox token. | `tsc --noEmit`, Zod schema unit tests, and API route tests verify deterministic co-occurrence ordering, invalid transition rejection (`400`/`409`), passcode/sandbox gate enforcement, and zero-PII CSV export. |
| **M5 — Operational Workbench UI (Next.js + Tailwind)** | **8.0h** | Build 4 focused views: (1) **Triage Queue** (co-occurrence ranked, cohort filter, `C1` shown as attribute badge, `C2` hidden, featured co-occurrence presets like `C3 + C1`); (2) **Tender Evidence Drawer** (consortium-aware offer breakdown, `SOURCE_CONFLICT` callout, benign-explanation checklist, gated disposition form + append-only audit trail); (3) **Buyer–Supplier Patterns** (buyer-level `D1` near-cap share vs. regional base rate, Art. 49 rotation `D2`, direct concentration `D3`); (4) **Snapshot & Lineage Panel** (Jan 2026 cut-off manifest, per-month 2024 counts, Nov `cup_csv` tag badge, parent-base guard & counts-only Oct/Nov summary). | Clean visual layout with zero console errors; manual end-to-end flow verified on co-occurrence escalation (`B0ACFF0E40`) and `SOURCE_CONFLICT` dismissal (`B0D35C06FD`). |
| **M6 — Production Deploy (Vercel + Neon Postgres)** | **3.0h** | Provision Neon Postgres, run `prisma migrate deploy`, seed full-year 2024 masked Lombardia tables via `pipeline/seed_postgres.py`, configure Vercel environment variables (`DATABASE_URL`, `REVIEWER_PASSCODE`), deploy Next.js app, and run live smoke + zero-PII regex checks against production URL. | Public HTTPS URL responds cleanly on real 2024 Lombardia data; public visitors can inspect all views read-only; passcode/sandbox writeback persists across reload; automated smoke script verifies zero 16-char CFs on live API payloads. |
| **M7 — Verification, Public README & Demo Walkthrough** | **3.0h** | Write public `README.md` (`CC BY-SA 4.0` attribution, architecture, offline reproducibility, explicit assumptions & limitations, zero named firms), run full offline `pytest` + `ruff` + `tsc` + `next build`, and record a 3-minute demo walkthrough explicitly featuring: (a) **escalation** of a co-occurring tender (`B0ACFF0E40`, 13d open window + single offer), (b) **dismissal** of a `SOURCE_CONFLICT` false single-bid case (`B0D35C06FD`, `n_off=1` overruled by `7` offers), and (c) **buyer-level D1 + lineage provenance**. | Clean `make verify` passes on a fresh checkout; public repo contains zero data files, zero HMAC salts, and zero named firms next to flags. |

---

## 3. Explicit Non-Goals & Cut Lines (Protect the 36h Budget)

**Out of scope for MVP:**
1. No Python at runtime (offline pipeline only).
2. No OpenCoesione / ReGiS joins (dropped after gate check 7).
3. No variant cost-overrun calculations (`varianti_csv.csv` lacks amount columns).
4. No C2 UI surface (`0` fires on 2024 PCP; documented & evaluated offline only).
5. No per-CIG Oct/Nov delta diff browser (M2 lineage inspector is counts-only + parent-base guard + regeneration log).
6. No ML fraud scores, geocoding/maps, or live `dati.anticorruzione.it` scraping.

**Cut line if schedule tightens at Hour 28:** Use per-session sandbox cookie writeback only (deferring shared passcode auth) and trim monthly seasonality bar chart to a compact table in the Lineage Panel. **Never cut:** Vercel + Neon public deployment, PII masking tests, `(cig, id_aggiudicazione)` join contract, flipped consortium-aware `C1` + `SOURCE_CONFLICT` dismissal workflow, buyer-level `D1`, or parent-base guard.
