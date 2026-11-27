import { z } from "zod";
import { HIDDEN_RULE_IDS, UI_VISIBLE_RULE_IDS } from "./constants";
import { containsEmbeddedPersonalCf } from "./pii-guard";

export const REVIEW_STATUSES = [
  "NEW",
  "UNDER_REVIEW",
  "DISMISSED_BENIGN",
  "REQUEST_DOCS",
  "ESCALATE_AUDIT",
] as const;

export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const ReviewStatusSchema = z.enum(REVIEW_STATUSES);

export const TARGET_REVIEW_STATUSES = [
  "UNDER_REVIEW",
  "DISMISSED_BENIGN",
  "REQUEST_DOCS",
  "ESCALATE_AUDIT",
] as const;
export type TargetReviewStatus = (typeof TARGET_REVIEW_STATUSES)[number];

export const ALLOWED_TRANSITIONS: Record<ReviewStatus, readonly TargetReviewStatus[]> = {
  NEW: ["UNDER_REVIEW"],
  UNDER_REVIEW: ["DISMISSED_BENIGN", "REQUEST_DOCS", "ESCALATE_AUDIT"],
  REQUEST_DOCS: ["UNDER_REVIEW", "DISMISSED_BENIGN", "ESCALATE_AUDIT"],
  DISMISSED_BENIGN: ["UNDER_REVIEW"],
  ESCALATE_AUDIT: ["UNDER_REVIEW"],
};

export function isValidReviewTransition(from: ReviewStatus, to: ReviewStatus): boolean {
  if (to === "NEW") return false;
  return ALLOWED_TRANSITIONS[from].includes(to as TargetReviewStatus);
}

/** Strict enum of benign-explanation checklist IDs (no free-text smuggling in benignChecks). */
export const BENIGN_CHECK_IDS = [
  "C1_SOURCE_CONFLICT_MULTIOFFER_VERIFIED",
  "C1_THIN_SPECIALIZED_MARKET",
  "C1_ART76_OR_ART193_STRUCTURAL",
  "C3_TED_TRANSMISSION_LAG_PLAUSIBLE",
  "C3_ART71_PRIOR_NOTICE_OR_URGENCY",
  "D1_LEGITIMATE_FRAMEWORK_CEILING",
  "D2_ART49_C4_DEROGATION_DOCUMENTED",
  "D2_ART49_C3_VALUE_BAND_OR_SUBCATEGORY",
  "D2_CPV_99999999_UNRELATED_OBJECT",
  "D2_SPLIT_DISTINCT_NEEDS_DOCUMENTED",
  "D3_SMALL_BUYER_ESSENTIAL_VENDOR",
  "E1_UNFORESEEN_SITE_OR_ART60_REVISION",
] as const;

export type BenignCheckId = (typeof BENIGN_CHECK_IDS)[number];
export const BenignCheckIdSchema = z.enum(BENIGN_CHECK_IDS);

export const BENIGN_CHECK_LABELS: Record<BenignCheckId, string> = {
  C1_SOURCE_CONFLICT_MULTIOFFER_VERIFIED:
    "C1: Consortium-aware partecipanti and/or n_amm confirm >=2 genuine offers (overrules n_off=1)",
  C1_THIN_SPECIALIZED_MARKET:
    "C1: Thin specialized regional market or high mandatory SOA/prezzario technical threshold",
  C1_ART76_OR_ART193_STRUCTURAL:
    "C1: Structural single bidder (Art. 76 exclusivity or Art. 193 project-finance promoter)",
  C3_TED_TRANSMISSION_LAG_PLAUSIBLE:
    "C3: Window difference consistent with TED dispatch-to-ANAC publication lag (1–5 days)",
  C3_ART71_PRIOR_NOTICE_OR_URGENCY:
    "C3: Lawful Art. 71 c.2 reduction (Prior Indicative Notice) or motivated urgency in dossier",
  D1_LEGITIMATE_FRAMEWORK_CEILING:
    "D1: Legitimate single-operator framework ceiling or annual budget sized to Art. 50 cap",
  D2_ART49_C4_DEROGATION_DOCUMENTED:
    "D2: Motivated Art. 49 c.4 derogation (market structure / OEM exclusivity)",
  D2_ART49_C3_VALUE_BAND_OR_SUBCATEGORY:
    "D2: Distinct Art. 49 c.3 buyer value band or distinct sub-category within 3-digit CPV group",
  D2_CPV_99999999_UNRELATED_OBJECT:
    "D2-B: Placeholder CPV 99999999 inspected — tender object texts cover unrelated categories",
  D2_SPLIT_DISTINCT_NEEDS_DOCUMENTED:
    "D2-SPLIT: Concurrent awards cover distinct, separately foreseeable needs (sites, lots, emergencies)",
  D3_SMALL_BUYER_ESSENTIAL_VENDOR:
    "D3: Low-volume buyer where a single essential IT/energy/maintenance contract dominates spend",
  E1_UNFORESEEN_SITE_OR_ART60_REVISION:
    "E1: Unforeseen physical/site condition, statutory Art. 60 price revision, or budgeted option",
};

export const REASON_CODES_BY_STATUS = {
  UNDER_REVIEW: ["INITIAL_TRIAGE", "REOPENED_FOR_REVIEW", "DOCS_RECEIVED_REASSESS"],
  DISMISSED_BENIGN: [
    "SOURCE_CONFLICT_FALSE_SINGLE_BID",
    "ART49_C4_MOTIVATED_DEROGATION",
    "ART49_C3_DISTINCT_VALUE_BAND",
    "ART71_PRIOR_NOTICE_OR_URGENCY",
    "TED_PUBLICATION_DATE_LAG",
    "STRUCTURAL_MARKET_THINNESS",
    "LEGITIMATE_FRAMEWORK_CEILING",
    "STATUTORY_PRICE_REVISION_OR_SITE_CONDITION",
    "OTHER_BENIGN_VERIFIED",
  ],
  REQUEST_DOCS: [
    "VERIFY_TED_TRANSMISSION_DATE",
    "VERIFY_ART49_ROTATION_DEROGATION",
    "VERIFY_ART50_NO_ARTIFICIAL_SPLIT",
    "VERIFY_SINGLE_OFFER_SPECS",
    "VERIFY_VARIANT_APPROVAL_DOSSIER",
    "VERIFY_CONSORTIUM_OFFER_COUNT",
  ],
  ESCALATE_AUDIT: [
    "COOCCURRING_SHORT_WINDOW_SINGLE_OFFER",
    "BELOW_15D_MINIMUM_WINDOW",
    "REPEATED_CONSECUTIVE_ART49_PATTERN",
    "CONCURRENT_SPLIT_AT_ART50_CAP",
    "BUYER_ART50_THRESHOLD_BUNCHING",
    "HIGH_DIRECT_SUPPLIER_CONCENTRATION",
    "MULTIPLE_CONVERGING_INDICATORS",
  ],
} as const;

export const ALL_REASON_CODES = [
  ...REASON_CODES_BY_STATUS.UNDER_REVIEW,
  ...REASON_CODES_BY_STATUS.DISMISSED_BENIGN,
  ...REASON_CODES_BY_STATUS.REQUEST_DOCS,
  ...REASON_CODES_BY_STATUS.ESCALATE_AUDIT,
] as const;

export type ReasonCode = (typeof ALL_REASON_CODES)[number];

export const REASON_CODE_LABELS: Record<ReasonCode, string> = {
  INITIAL_TRIAGE: "Opened for initial triage review",
  REOPENED_FOR_REVIEW: "Reopened for further review",
  DOCS_RECEIVED_REASSESS: "Supporting documents received; reassessing",
  SOURCE_CONFLICT_FALSE_SINGLE_BID:
    "Dismissed: num_imprese_offerenti=1 overruled by multi-offer partecipanti / n_amm",
  ART49_C4_MOTIVATED_DEROGATION: "Dismissed: Art. 49 c.4 motivated derogation / market structure",
  ART49_C3_DISTINCT_VALUE_BAND: "Dismissed: Art. 49 c.3 distinct buyer value band",
  ART71_PRIOR_NOTICE_OR_URGENCY: "Dismissed: Art. 71 c.2 prior notice or documented urgency",
  TED_PUBLICATION_DATE_LAG: "Dismissed: window within TED transmission-to-ANAC publication lag",
  STRUCTURAL_MARKET_THINNESS: "Dismissed: structural single-bidder market / Art. 76 or Art. 193",
  LEGITIMATE_FRAMEWORK_CEILING: "Dismissed: legitimate framework ceiling sized to Art. 50 cap",
  STATUTORY_PRICE_REVISION_OR_SITE_CONDITION:
    "Dismissed: statutory price revision (Art. 60) or unforeseen site condition",
  OTHER_BENIGN_VERIFIED: "Dismissed: other benign explanation verified in notes",
  VERIFY_TED_TRANSMISSION_DATE: "Request TED dispatch receipt to verify statutory clock start",
  VERIFY_ART49_ROTATION_DEROGATION: "Request Art. 49 rotation derogation memo from RUP",
  VERIFY_ART50_NO_ARTIFICIAL_SPLIT: "Request technical scope justifying Art. 50 direct sizing",
  VERIFY_SINGLE_OFFER_SPECS: "Request tender specs & market-consultation record for single offer",
  VERIFY_VARIANT_APPROVAL_DOSSIER: "Request Art. 120 variant approval dossier & cost impact",
  VERIFY_CONSORTIUM_OFFER_COUNT: "Request bid-opening minutes to reconcile source conflict",
  COOCCURRING_SHORT_WINDOW_SINGLE_OFFER:
    "Escalate: short above-EU bidding window co-occurring with corroborated single offer",
  BELOW_15D_MINIMUM_WINDOW:
    "Escalate: above-EU open/restricted window below even the 15-day reduced minimum",
  REPEATED_CONSECUTIVE_ART49_PATTERN:
    "Escalate: outgoing contractor re-awarded > 30 days later in same 3-digit CPV group (Art. 49)",
  CONCURRENT_SPLIT_AT_ART50_CAP:
    "Escalate: concurrent awards to one supplier (<= 7 days) summing to the Art. 50 cap (Art. 14 split)",
  BUYER_ART50_THRESHOLD_BUNCHING:
    "Escalate: buyer-level Art. 50 near-cap bunching materially above 2.85% regional base rate",
  HIGH_DIRECT_SUPPLIER_CONCENTRATION:
    "Escalate: high direct-award spend concentration (>=50%) on single supplier",
  MULTIPLE_CONVERGING_INDICATORS:
    "Escalate: indicators from two or more distinct indicator families converge (same-pair D2/D3 counts once)",
};

export const CigSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{10}$/, "CIG must be a 10-character alphanumeric code");

/**
 * Strict transition payload:
 * - No client-chosen `actorLabel` (`.strict()` rejects unknown fields with 400).
 * - `benignChecks` restricted to predefined enum IDs.
 * - `notes` rejected at write time if an Italian personal Codice Fiscale is detected.
 */
export const CreateReviewTransitionSchema = z
  .object({
    cig: CigSchema,
    toStatus: z.enum(TARGET_REVIEW_STATUSES),
    reasonCode: z.enum(ALL_REASON_CODES).optional().nullable(),
    benignChecks: z.array(BenignCheckIdSchema).max(BENIGN_CHECK_IDS.length).optional().default([]),
    notes: z.string().trim().max(2000).optional().default(""),
  })
  .strict()
  .superRefine((val, ctx) => {
    const allowedCodes = REASON_CODES_BY_STATUS[val.toStatus] as readonly string[];
    const requiresReason = val.toStatus !== "UNDER_REVIEW";

    if (requiresReason && !val.reasonCode) {
      ctx.addIssue({
        code: "custom",
        path: ["reasonCode"],
        message: `reasonCode is required when transitioning to ${val.toStatus}`,
      });
    } else if (val.reasonCode && !allowedCodes.includes(val.reasonCode)) {
      ctx.addIssue({
        code: "custom",
        path: ["reasonCode"],
        message: `reasonCode "${val.reasonCode}" is not valid for status ${val.toStatus}`,
      });
    }

    if (val.reasonCode === "OTHER_BENIGN_VERIFIED" && val.notes.length < 5) {
      ctx.addIssue({
        code: "custom",
        path: ["notes"],
        message: "notes (>= 5 characters) are required when using OTHER_BENIGN_VERIFIED",
      });
    }

    if (containsEmbeddedPersonalCf(val.notes)) {
      ctx.addIssue({
        code: "custom",
        path: ["notes"],
        message:
          "notes must not contain a personal Codice Fiscale (PII is blocked at write time)",
      });
    }

    for (const check of val.benignChecks) {
      if (containsEmbeddedPersonalCf(check)) {
        ctx.addIssue({
          code: "custom",
          path: ["benignChecks"],
          message: "benignChecks must not contain a personal Codice Fiscale",
        });
      }
    }
  });

export type CreateReviewTransitionInput = z.infer<typeof CreateReviewTransitionSchema>;

export const QueuePresetSchema = z.enum([
  "ALL",
  "COOCCURRENCE",
  "C3_C1",
  "C3_STRONG_MOD",
  "FALSE_SINGLE_BID",
  "D1_BUYER",
  "D2_CONSECUTIVE",
  "D3_CONCENTRATION",
  "E1_VARIANTS",
]);

export const QueueQuerySchema = z
  .object({
    cohort: z
      .enum(["ALL", "DIRECT_STANDALONE", "DIRECT_OTHER", "COMPETITIVE"])
      .optional()
      .default("ALL"),
    preset: QueuePresetSchema.optional().default("ALL"),
    ruleId: z.string().trim().optional(),
    c3Tier: z.enum(["STRONG", "MODERATE", "WEAK"]).optional(),
    c1Badge: z
      .enum([
        "CORROBORATED",
        "SINGLE_SOURCE",
        "SOURCE_CONFLICT",
        "SOURCE_CONFLICT_FALSE_SINGLE_BID",
        "ZERO_ADMITTED_ANOMALY",
      ])
      .optional(),
    d2Status: z
      .enum([
        "CONSECUTIVE_FLAGGED",
        "SAME_SUPPLIER_LE7D",
        "SAME_SUPPLIER_8_30D",
        "ROTATED_DIFFERENT_SUPPLIER",
        "NOT_EVALUABLE",
        "EXEMPT_LT_5K",
        "NOT_APPLICABLE",
      ])
      .optional(),
    reviewStatus: z
      .enum(["ALL", "NEW", "UNDER_REVIEW", "DISMISSED_BENIGN", "REQUEST_DOCS", "ESCALATE_AUDIT"])
      .optional()
      .default("ALL"),
    buyerKey: z.string().trim().max(40).optional(),
    supplierKey: z.string().trim().max(40).optional(),
    q: z.string().trim().max(120).optional(),
    pnrrOnly: z
      .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
      .optional()
      .transform((v) => v === true || v === "true" || v === "1"),
    minSignals: z.coerce.number().int().min(0).max(10).optional(),
    page: z.coerce.number().int().min(1).max(5000).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
  })
  .superRefine((val, ctx) => {
    if (val.ruleId) {
      if (HIDDEN_RULE_IDS.has(val.ruleId)) {
        ctx.addIssue({
          code: "custom",
          path: ["ruleId"],
          message: `${val.ruleId} is evaluated offline only and hidden from the UI`,
        });
      } else if (!(UI_VISIBLE_RULE_IDS as readonly string[]).includes(val.ruleId)) {
        ctx.addIssue({
          code: "custom",
          path: ["ruleId"],
          message: `Unknown ruleId "${val.ruleId}"`,
        });
      }
    }
  });

export type QueueQuery = z.infer<typeof QueueQuerySchema>;

export const BuyersQuerySchema = z.object({
  tab: z.enum(["d1", "d2", "d3"]).optional().default("d1"),
  flaggedOnly: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional()
    .transform((v) => (v === undefined ? true : v === true || v === "true" || v === "1")),
  d2Tier: z.enum(["ALL", "D2A_VERIFIED_CPV", "D2B_CPV_UNAVAILABLE"]).optional().default("ALL"),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export type BuyersQuery = z.infer<typeof BuyersQuerySchema>;

export const ReviewsQuerySchema = z.object({
  cig: CigSchema.optional(),
  status: z
    .enum(["ALL", "NEW", "UNDER_REVIEW", "DISMISSED_BENIGN", "REQUEST_DOCS", "ESCALATE_AUDIT"])
    .optional()
    .default("ALL"),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

export type ReviewsQuery = z.infer<typeof ReviewsQuerySchema>;

export const AuthSessionBodySchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("passcode"),
      passcode: z.string().min(1, "Passcode is required").max(256),
    })
    .strict(),
  z
    .object({
      mode: z.literal("sandbox"),
    })
    .strict(),
]);

export type AuthSessionBody = z.infer<typeof AuthSessionBodySchema>;
