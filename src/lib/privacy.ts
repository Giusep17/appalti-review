import type { AuthContext } from "./auth";

/**
 * GDPR Recital 26: pseudonymised data is still personal data. Indicators attached to tenders
 * won by pseudonymised natural persons (sole traders, professionals) are therefore withheld
 * from every non-reviewer view (anonymous and sandbox), and a transparent count is shown
 * instead. Only an authenticated official reviewer sees them.
 */
export interface PrivacyOptions {
  withholdNaturalPersonFlags: boolean;
}

export interface PrivacySummaryDto {
  naturalPersonFlagsWithheld: boolean;
  withheldFlaggedTenders: number;
  withheldFlaggedPairs: number;
}

export const NO_PRIVACY_WITHHOLDING: PrivacyOptions = { withholdNaturalPersonFlags: false };

export function privacyOptionsFor(auth: Pick<AuthContext, "mode">): PrivacyOptions {
  return { withholdNaturalPersonFlags: auth.mode !== "PASSCODE" };
}

export function isNaturalPersonFlagged(t: {
  hasNaturalPersonWinner: boolean;
  totalTriageSignals: number;
  secondaryFlagCount: number;
}): boolean {
  return t.hasNaturalPersonWinner && (t.totalTriageSignals > 0 || t.secondaryFlagCount > 0);
}
