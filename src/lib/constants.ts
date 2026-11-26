export const ANAC_LICENCE = "CC BY-SA 4.0 (ANAC)";
export const TARGET_REGION = "SEZIONE REGIONALE LOMBARDIA";
export const ANALYTIC_CUTOFF_LABEL = "2026-01 (Frozen Jan 2026 ANAC BDNCP base)";
export const CUP_TAG_AS_OF_DATE = "2026-11-03";
export const DEFAULT_D1_REGIONAL_BASE_RATE_PCT = 2.85;

/** Hard security / quota constants for writeback endpoints */
export const MAX_REQUEST_BODY_BYTES = 16 * 1024; // 16 KB
export const MAX_SANDBOX_EVENTS_PER_SCOPE = 100;
export const SANDBOX_RETENTION_DAYS = 7;

/** Rules evaluated strictly offline and never surfaced in UI or API payloads. */
export const HIDDEN_RULE_IDS = new Set<string>(["C2_ALL_BUT_ONE_EXCLUDED"]);

export const UI_VISIBLE_RULE_IDS = [
  "D1_BUYER_BUNCHING",
  "D2A_ROTATION_VERIFIED_CPV",
  "D2B_REPEAT_CPV_UNAVAILABLE",
  "D2_REPEAT_SUPPLIER_ATTR",
  "D3_BUYER_SUPPLIER_CONCENTRATION",
  "C1_SINGLE_OFFER_ATTR",
  "C1_SOURCE_CONFLICT_DISMISSAL",
  "C3_SHORT_WINDOW_OPEN_RESTRICTED",
  "C3_PROCEDURE_LOT_REF",
  "E1_POST_AWARD_VARIANT",
] as const;

export const D2_ROTATION_STATUSES = [
  "CONSECUTIVE_FLAGGED",
  "ROTATED_DIFFERENT_SUPPLIER",
  "NOT_EVALUABLE",
  "EXEMPT_LT_5K",
  "NOT_APPLICABLE",
] as const;

export type D2RotationStatus = (typeof D2_ROTATION_STATUSES)[number];

export const REDACTED_PERSON_NAME = "[SOLE TRADER — REDACTED]";
