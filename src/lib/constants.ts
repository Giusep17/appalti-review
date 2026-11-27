/** Short licence tag (ASCII-safe for HTTP headers). Full attribution: `ANAC_ATTRIBUTION`. */
export const ANAC_LICENCE = "CC BY-SA 4.0 (ANAC)";

export const REPO_URL = "https://github.com/Giusep17/appalti-review";
export const METHODOLOGY_URL = `${REPO_URL}/blob/main/RED_FLAGS.md`;
/** Deep link into RED_FLAGS.md for a rule id (anchors `rule-d1` ... `rule-e1`). */
export function methodologyUrlFor(ruleId: string): string {
  const m = /^(D1|D2|D3|C1|C2|C3|E1)/.exec(ruleId);
  return m ? `${METHODOLOGY_URL}#rule-${m[1].toLowerCase()}` : METHODOLOGY_URL;
}

/** Public corrections channel (no personal e-mail published). */
export const CORRECTIONS_URL = `${REPO_URL}/issues/new?title=Correction%20request%3A%20CIG%20`;

/**
 * Complete CC BY-SA 4.0 attribution (§3(a)(1): creator, licence URI, source, indication of
 * changes; §3(b): ShareAlike for adapted material).
 */
export const ANAC_ATTRIBUTION = {
  licenceName: "Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  creator: "ANAC — Autorità Nazionale Anticorruzione, Banca Dati Nazionale dei Contratti Pubblici (BDNCP)",
  sourceUrl: "https://dati.anticorruzione.it/opendata",
  modifications: [
    "filtered to Sezione Regionale Lombardia, procedures published in 2024, health-sector buyers and CPV 33/85 excluded",
    "natural persons (sole traders, professionals, personal tax codes in text) pseudonymised with keyed HMAC-SHA256 and names redacted",
    "joined across cig, aggiudicazioni, aggiudicatari, partecipanti, varianti, subappalti and cup tables",
    "statutory integrity indicators (D1, D2-SPLIT, D2-ROTATION, D3, C1, C3, E1) computed and added",
  ],
  derivedLicenceNotice:
    "Derived datasets and CSV exports are licensed under CC BY-SA 4.0. Indicators are audit cues, not findings of wrongdoing. No endorsement by ANAC is implied.",
} as const;

/** One-line attribution suitable for CSV cells and footers. */
export const ANAC_ATTRIBUTION_LINE =
  "Source: ANAC BDNCP open data (https://dati.anticorruzione.it/opendata), CC BY-SA 4.0 " +
  "(https://creativecommons.org/licenses/by-sa/4.0/). Modified: Lombardia 2024 non-health subset, " +
  "natural persons pseudonymised, statutory indicators added. Derived data under CC BY-SA 4.0.";
export const TARGET_REGION = "SEZIONE REGIONALE LOMBARDIA";
export const ANALYTIC_CUTOFF_LABEL = "2026-01 (Frozen Jan 2026 ANAC BDNCP base)";
export const CUP_TAG_AS_OF_DATE = "2026-11-03";
export const DEFAULT_D1_REGIONAL_BASE_RATE_PCT = 2.85;

/** Hard security / quota constants for writeback endpoints */
export const MAX_REQUEST_BODY_BYTES = 16 * 1024; // 16 KB
export const MAX_SANDBOX_EVENTS_PER_SCOPE = 100;
/** Global ceiling across ALL `sandbox_%` scopes so anonymous sessions cannot fill the database. */
export const MAX_SANDBOX_EVENTS_GLOBAL = 5000;
export const SANDBOX_RETENTION_DAYS = 7;

/** Rules evaluated strictly offline and never surfaced in UI or API payloads. */
export const HIDDEN_RULE_IDS = new Set<string>(["C2_ALL_BUT_ONE_EXCLUDED"]);

export const UI_VISIBLE_RULE_IDS = [
  "D1_BUYER_BUNCHING",
  "D2A_SPLIT_VERIFIED_CPV",
  "D2B_SPLIT_CPV_UNAVAILABLE",
  "D2_SPLIT_CLUSTER_REF",
  "D2A_ROTATION_VERIFIED_CPV",
  "D2B_REPEAT_CPV_UNAVAILABLE",
  "D2_SHORT_GAP_REPEAT_ATTR",
  "D2_REPEAT_SUPPLIER_ATTR",
  "D3_BUYER_SUPPLIER_CONCENTRATION",
  "C1_SINGLE_OFFER_ATTR",
  "C1_SOURCE_CONFLICT_DISMISSAL",
  "C1_SOURCE_CONFLICT_UNRESOLVED",
  "C3_SHORT_WINDOW_OPEN_RESTRICTED",
  "C3_PROCEDURE_LOT_REF",
  "E1_POST_AWARD_VARIANT",
  "E1_SINGLE_VARIANT_ATTR",
] as const;

/** Rule IDs that only annotate a CIG (never escalate the queue). */
export const ATTRIBUTE_RULE_IDS = new Set<string>([
  "C1_SINGLE_OFFER_ATTR",
  "D2_REPEAT_SUPPLIER_ATTR",
  "D2_SHORT_GAP_REPEAT_ATTR",
  "D2_SPLIT_CLUSTER_REF",
  "C3_PROCEDURE_LOT_REF",
  "E1_SINGLE_VARIANT_ATTR",
]);

export const D2_ROTATION_STATUSES = [
  "CONSECUTIVE_FLAGGED",
  "SAME_SUPPLIER_LE7D",
  "SAME_SUPPLIER_8_30D",
  "ROTATED_DIFFERENT_SUPPLIER",
  "NOT_EVALUABLE",
  "EXEMPT_LT_5K",
  "NOT_APPLICABLE",
] as const;

export type D2RotationStatus = (typeof D2_ROTATION_STATUSES)[number];

export const REDACTED_PERSON_NAME = "[SOLE TRADER — REDACTED]";
