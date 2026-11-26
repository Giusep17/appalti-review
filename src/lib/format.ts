import type { D2RotationStatus } from "./constants";
import type { ReviewStatus } from "./review-workflow";

const EUR_FORMATTER = new Intl.NumberFormat("it-IT", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

const EUR_EXACT_FORMATTER = new Intl.NumberFormat("it-IT", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const INT_FORMATTER = new Intl.NumberFormat("en-US");

export function formatEur(value: number | null | undefined, exact = false): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return exact ? EUR_EXACT_FORMATTER.format(value) : EUR_FORMATTER.format(value);
}

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return INT_FORMATTER.format(value);
}

export function formatPct(ratioOrPct: number | null | undefined, isAlreadyPct = false): string {
  if (ratioOrPct === null || ratioOrPct === undefined || Number.isNaN(ratioOrPct)) return "—";
  const pct = isAlreadyPct ? ratioOrPct : ratioOrPct * 100;
  return `${pct.toFixed(1)}%`;
}

export interface BadgeSpec {
  label: string;
  shortLabel: string;
  tone: "rose" | "amber" | "emerald" | "indigo" | "slate";
  description: string;
}

export const RULE_DISPLAY: Record<string, BadgeSpec> = {
  D1_BUYER_BUNCHING: {
    label: "D1 Buyer Near-Cap Pattern",
    shortLabel: "D1 Buyer",
    tone: "amber",
    description:
      "Buyer shows repeated standalone direct awards at 90–100% of Art. 50 caps materially above the 2.85% regional base rate.",
  },
  D2A_ROTATION_VERIFIED_CPV: {
    label: "D2-A Consecutive Art. 49 (CPV3)",
    shortLabel: "D2-A Consec",
    tone: "rose",
    description:
      "Consecutive standalone direct award >= EUR 5,000 to the same supplier in the same 3-digit CPV group (distinct numero_gara).",
  },
  D2B_REPEAT_CPV_UNAVAILABLE: {
    label: "D2-B Consecutive (CPV Unavailable)",
    shortLabel: "D2-B CPV?",
    tone: "amber",
    description:
      "Consecutive direct award >= EUR 5,000 under placeholder CPV 99999999 (grouped by contract type; inspect object text).",
  },
  D2_REPEAT_SUPPLIER_ATTR: {
    label: "Repeat Supplier Attribute",
    shortLabel: "Repeat Attr",
    tone: "slate",
    description:
      "Non-consecutive repeat direct awards to the same supplier in 2024 (context attribute only; not a flag).",
  },
  D3_BUYER_SUPPLIER_CONCENTRATION: {
    label: "D3 Direct Concentration",
    shortLabel: "D3 Conc",
    tone: "amber",
    description:
      "Single supplier captures >= 50% of buyer's standalone direct-award spend (>= 3 buyer awards, >= EUR 20k).",
  },
  C1_SINGLE_OFFER_ATTR: {
    label: "C1 Single Offer (Base-Rate Attribute)",
    shortLabel: "C1 1-Offer",
    tone: "slate",
    description:
      "Consortium-aware single offer received (48.7% Lombardia competitive base rate; only escalates when co-occurring with another primary indicator).",
  },
  C1_SOURCE_CONFLICT_DISMISSAL: {
    label: "False Single-Bid Prevented",
    shortLabel: "Source Conflict",
    tone: "emerald",
    description:
      "ANAC PCP exported num_imprese_offerenti=1, overruled by >= 2 consortium-aware offers in partecipanti / numero_offerte_ammesse.",
  },
  C3_SHORT_WINDOW_OPEN_RESTRICTED: {
    label: "C3 Below 30-Day Reference",
    shortLabel: "C3 Window",
    tone: "rose",
    description:
      "Procedure-level open/restricted bidding window below the 30-day reference (tiered Strong / Moderate / Weak) or bottom procedure decile.",
  },
  C3_PROCEDURE_LOT_REF: {
    label: "C3 Procedure Lot Link",
    shortLabel: "C3 Lot Ref",
    tone: "slate",
    description:
      "Sibling lot of a multi-lot procedure whose C3 window is scored once on its representative CIG.",
  },
  E1_POST_AWARD_VARIANT: {
    label: "E1 Post-Award Variant",
    shortLabel: "E1 Variant",
    tone: "indigo",
    description:
      "One or more post-award contract modifications recorded under Art. 120 D.Lgs. 36/2023 (count & motivo only; no monetary overrun field in ANAC varianti).",
  },
};

export const C1_BADGE_DISPLAY: Record<string, { label: string; tone: BadgeSpec["tone"] }> = {
  CORROBORATED: { label: "Corroborated (part=1 & n_amm=1)", tone: "amber" },
  SINGLE_SOURCE: { label: "Single Source (n_amm missing)", tone: "slate" },
  SOURCE_CONFLICT: { label: "Source Conflict (part vs n_amm)", tone: "rose" },
  SOURCE_CONFLICT_FALSE_SINGLE_BID: {
    label: "False Single-Bid Overruled (n_off=1 vs >=2 offers)",
    tone: "emerald",
  },
  ZERO_ADMITTED_ANOMALY: { label: "Zero Admitted Anomaly (n_amm=0)", tone: "rose" },
  MULTI_OFFER: { label: "Multi-Offer (>=2)", tone: "emerald" },
  MISSING: { label: "Offer Data Missing", tone: "slate" },
};

export const C3_TIER_DISPLAY: Record<
  string,
  { label: string; shortLabel: string; tone: BadgeSpec["tone"] }
> = {
  STRONG: {
    label: "Strong (< 15d — below reduced minimum)",
    shortLabel: "C3 Strong <15d",
    tone: "rose",
  },
  MODERATE: {
    label: "Moderate (15–24d — below 30-day reference)",
    shortLabel: "C3 Mod 15–24d",
    tone: "amber",
  },
  WEAK: {
    label: "Weak (25–29d — within plausible publication lag)",
    shortLabel: "C3 Weak 25–29d",
    tone: "slate",
  },
  NONE: { label: "None", shortLabel: "", tone: "slate" },
};

export const D2_STATUS_DISPLAY: Record<
  D2RotationStatus,
  { label: string; shortLabel: string; tone: BadgeSpec["tone"] }
> = {
  CONSECUTIVE_FLAGGED: {
    label: "Consecutive same-supplier award (Art. 49 check)",
    shortLabel: "D2 Consecutive",
    tone: "rose",
  },
  ROTATED_DIFFERENT_SUPPLIER: {
    label: "Rotated (prior 2024 award went to different supplier)",
    shortLabel: "D2 Rotated",
    tone: "emerald",
  },
  NOT_EVALUABLE: {
    label: "Not evaluable — no prior 2024 award in this buyer × category (2023 outside snapshot)",
    shortLabel: "D2 Not Evaluable",
    tone: "slate",
  },
  EXEMPT_LT_5K: {
    label: "Art. 49 c.6 exempt (< EUR 5,000; still tracked as predecessor)",
    shortLabel: "D2 <€5k Exempt",
    tone: "slate",
  },
  NOT_APPLICABLE: {
    label: "Not applicable (outside standalone direct cohort)",
    shortLabel: "",
    tone: "slate",
  },
};

export const REVIEW_STATUS_DISPLAY: Record<
  ReviewStatus,
  { label: string; tone: BadgeSpec["tone"] }
> = {
  NEW: { label: "New", tone: "slate" },
  UNDER_REVIEW: { label: "Under Review", tone: "indigo" },
  DISMISSED_BENIGN: { label: "Dismissed (Benign)", tone: "emerald" },
  REQUEST_DOCS: { label: "Request Docs", tone: "amber" },
  ESCALATE_AUDIT: { label: "Escalate Audit", tone: "rose" },
};

export const COHORT_LABELS: Record<string, string> = {
  ALL: "All Cohorts",
  DIRECT_STANDALONE: "Direct Standalone",
  DIRECT_OTHER: "Direct Other (AQ / In-House)",
  COMPETITIVE: "Competitive",
};

export function toneClasses(tone: BadgeSpec["tone"]): string {
  switch (tone) {
    case "rose":
      return "border-rose-200 bg-rose-50 text-rose-800";
    case "amber":
      return "border-amber-200 bg-amber-50 text-amber-800";
    case "emerald":
      return "border-emerald-200 bg-emerald-50 text-emerald-800";
    case "indigo":
      return "border-indigo-200 bg-indigo-50 text-indigo-800";
    case "slate":
    default:
      return "border-slate-200 bg-slate-100 text-slate-700";
  }
}
