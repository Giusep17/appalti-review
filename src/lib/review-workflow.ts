import { z } from "zod";
import { HIDDEN_RULE_IDS, UI_VISIBLE_RULE_IDS } from "./constants";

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
    "Escalate: repeated consecutive Art. 49 direct re-awards in same 3-digit CPV group",
  BUYER_ART50_THRESHOLD_BUNCHING:
    "Escalate: buyer-level Art. 50 near-cap bunching materially above 2.85% regional base rate",
  HIGH_DIRECT_SUPPLIER_CONCENTRATION:
    "Escalate: high direct-award spend concentration (>=50%) on single supplier",
  MULTIPLE_CONVERGING_INDICATORS: "Escalate: multiple independent integrity indicators converge",
};

export const CigSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{10}$/, "CIG must be a 10-character alphanumeric code");

export const CreateReviewTransitionSchema = z
  .object({
    cig: CigSchema,
    toStatus: z.enum(TARGET_REVIEW_STATUSES),
    reasonCode: z.enum(ALL_REASON_CODES).optional().nullable(),
    benignChecks: z.array(z.string().trim().min(1).max(200)).max(20).optional().default([]),
    notes: z.string().trim().max(2000).optional().default(""),
    actorLabel: z.string().trim().min(1).max(60).optional(),
  })
  .superRefine((val, ctx) => {
    const allowedCodes = REASON_CODES_BY_STATUS[val.toStatus] as readonly string[];
    const requiresReason = val.toStatus !== "UNDER_REVIEW";

    if (requiresReason && !val.reasonCode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reasonCode"],
        message: `reasonCode is required when transitioning to ${val.toStatus}`,
      });
      return;
    }

    if (val.reasonCode && !allowedCodes.includes(val.reasonCode)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reasonCode"],
        message: `reasonCode "${val.reasonCode}" is not valid for status ${val.toStatus}`,
      });
    }

    if (val.reasonCode === "OTHER_BENIGN_VERIFIED" && val.notes.length < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["notes"],
        message: "notes (>= 5 characters) are required when using OTHER_BENIGN_VERIFIED",
      });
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
          code: z.ZodIssueCode.custom,
          path: ["ruleId"],
          message: `${val.ruleId} is evaluated offline only and hidden from the UI`,
        });
      } else if (!(UI_VISIBLE_RULE_IDS as readonly string[]).includes(val.ruleId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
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
  z.object({
    mode: z.literal("passcode"),
    passcode: z.string().min(1, "Passcode is required").max(200),
  }),
  z.object({
    mode: z.literal("sandbox"),
  }),
]);

export type AuthSessionBody = z.infer<typeof AuthSessionBodySchema>;
