import { afterEach, describe, expect, it } from "vitest";
import {
  isStrongPasscode,
  issueReviewerSessionToken,
  SESSION_TTL_SECONDS,
  verifyReviewerCookieToken,
} from "../auth";
import { buildTriageCsv, sanitizeCsvCell } from "../csv-export";
import { assertZeroPersonalCfLeak, containsEmbeddedPersonalCf, PiiLeakError } from "../pii-guard";
import {
  CreateReviewTransitionSchema,
  isValidReviewTransition,
  QueueQuerySchema,
} from "../review-workflow";
import type { QueueTenderItem } from "../types";

const STRONG_PASSCODE = "RpctAudit!2024#Lombardia$StrongKey99";
const savedPasscode = process.env.REVIEWER_PASSCODE;

afterEach(() => {
  if (savedPasscode === undefined) {
    delete process.env.REVIEWER_PASSCODE;
  } else {
    process.env.REVIEWER_PASSCODE = savedPasscode;
  }
});

function makeSampleTender(overrides: Partial<QueueTenderItem> = {}): QueueTenderItem {
  return {
    cig: "B0ACFF0E40",
    sourceMonth: "2024_03",
    procBucket: "COMPETITIVE",
    tipoSceltaContraente: "PROCEDURA APERTA",
    oggettoPrincipaleContratto: "SERVIZI",
    oggettoLotto: "Servizio di trattamento digestato liquido",
    codCpv: "90513000-6",
    cpvDivision: "90",
    cpvGroup: "905",
    importoComplessivoGara: 2142000,
    importoLotto: 2142000,
    importoAggiudicazione: 2100000,
    effectiveValue: 2100000,
    dataPubblicazione: "2024-03-07",
    dataScadenzaOfferta: "2024-03-20",
    windowDays: 13,
    dataAggiudicazioneDefinitiva: "2024-04-15",
    buyerKey: "01234567890",
    buyerName: "UTILITY AMBIENTE S.P.A.",
    winnerCount: 1,
    primarySupplierKey: "09876543210",
    primarySupplierName: "FORNITORE AMBIENTE S.R.L.",
    hasNaturalPersonWinner: false,
    isPnrrPnc: false,
    cupCount: 1,
    hasSingleOfferAttr: true,
    c1ProvenanceBadge: "CORROBORATED",
    c1StructuralTag: "NONE",
    hasFalseSingleBidConflict: false,
    isNearCapAttr: false,
    d2RotationStatus: "NOT_APPLICABLE",
    hasRepeatSupplierAttr: false,
    c3Below30dTier: "STRONG",
    variantCount: 0,
    cigFlagCount: 1,
    pairBuyerFlagCount: 0,
    secondaryFlagCount: 0,
    c1CooccurrenceCount: 1,
    totalTriageSignals: 2,
    uiRuleIds: ["C1_SINGLE_OFFER_ATTR", "C3_SHORT_WINDOW_OPEN_RESTRICTED"],
    reviewCase: null,
    ...overrides,
  };
}

describe("review state machine & Zod 4 strict validation", () => {
  it("enforces NEW -> UNDER_REVIEW -> disposition transitions", () => {
    expect(isValidReviewTransition("NEW", "UNDER_REVIEW")).toBe(true);
    expect(isValidReviewTransition("NEW", "DISMISSED_BENIGN")).toBe(false);
    expect(isValidReviewTransition("NEW", "ESCALATE_AUDIT")).toBe(false);
    expect(isValidReviewTransition("NEW", "REQUEST_DOCS")).toBe(false);

    expect(isValidReviewTransition("UNDER_REVIEW", "DISMISSED_BENIGN")).toBe(true);
    expect(isValidReviewTransition("UNDER_REVIEW", "REQUEST_DOCS")).toBe(true);
    expect(isValidReviewTransition("UNDER_REVIEW", "ESCALATE_AUDIT")).toBe(true);
    expect(isValidReviewTransition("UNDER_REVIEW", "NEW")).toBe(false);

    expect(isValidReviewTransition("DISMISSED_BENIGN", "UNDER_REVIEW")).toBe(true);
    expect(isValidReviewTransition("DISMISSED_BENIGN", "ESCALATE_AUDIT")).toBe(false);
    expect(isValidReviewTransition("ESCALATE_AUDIT", "UNDER_REVIEW")).toBe(true);
  });

  it("enforces reasonCode, enum-only benignChecks, PII blocking in notes, and rejects client actorLabel", () => {
    // Missing reasonCode on ESCALATE_AUDIT -> fails
    expect(
      CreateReviewTransitionSchema.safeParse({
        cig: "b0acff0e40",
        toStatus: "ESCALATE_AUDIT",
      }).success,
    ).toBe(false);

    // Client-supplied actorLabel rejected by .strict()
    expect(
      CreateReviewTransitionSchema.safeParse({
        cig: "B0ACFF0E40",
        toStatus: "UNDER_REVIEW",
        actorLabel: "spoofed-auditor",
      }).success,
    ).toBe(false);

    // Free-text benignChecks rejected (must be checklist enum IDs)
    expect(
      CreateReviewTransitionSchema.safeParse({
        cig: "B0D35C06FD",
        toStatus: "DISMISSED_BENIGN",
        reasonCode: "SOURCE_CONFLICT_FALSE_SINGLE_BID",
        benignChecks: ["free-text-not-in-enum"],
      }).success,
    ).toBe(false);

    // Personal CF in notes rejected at write time
    const piiNotes = CreateReviewTransitionSchema.safeParse({
      cig: "B0ACFF0E40",
      toStatus: "UNDER_REVIEW",
      notes: "Contacted RUP RSSMRA80A01F205X by phone",
    });
    expect(piiNotes.success).toBe(false);

    // Valid transition with enum benignChecks passes
    const validDismiss = CreateReviewTransitionSchema.safeParse({
      cig: "b0d35c06fd",
      toStatus: "DISMISSED_BENIGN",
      reasonCode: "SOURCE_CONFLICT_FALSE_SINGLE_BID",
      benignChecks: ["C1_SOURCE_CONFLICT_MULTIOFFER_VERIFIED"],
      notes: "Verified 7 consortium-aware offers and 7 admitted offers.",
    });
    expect(validDismiss.success).toBe(true);
    if (validDismiss.success) {
      expect(validDismiss.data.cig).toBe("B0D35C06FD");
    }
  });

  it("blocks C2_ALL_BUT_ONE_EXCLUDED in QueueQuerySchema", () => {
    const res = QueueQuerySchema.safeParse({
      ruleId: "C2_ALL_BUT_ONE_EXCLUDED",
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0]?.message).toContain("hidden from the UI");
    }
  });
});

describe("passcode strength & HMAC-signed iat token expiry", () => {
  it("requires >= 32 chars and entropy for REVIEWER_PASSCODE and enforces 7-day token expiry", () => {
    expect(isStrongPasscode("short-passcode")).toBe(false);
    expect(isStrongPasscode("a".repeat(40))).toBe(false);
    expect(isStrongPasscode(STRONG_PASSCODE)).toBe(true);

    process.env.REVIEWER_PASSCODE = STRONG_PASSCODE;
    const t0 = 1_700_000_000_000;
    const token = issueReviewerSessionToken(STRONG_PASSCODE, t0);
    expect(token).toMatch(/^\d+\.[a-f0-9]{64}$/);

    // Valid right away and at 6.9 days
    expect(verifyReviewerCookieToken(token, t0 + 1000)).toBe(true);
    expect(verifyReviewerCookieToken(token, t0 + (SESSION_TTL_SECONDS - 60) * 1000)).toBe(true);

    // Expired past 7 days -> rejected server-side
    expect(verifyReviewerCookieToken(token, t0 + (SESSION_TTL_SECONDS + 10) * 1000)).toBe(false);

    // Tampered iat -> HMAC fails
    const [, sig] = token.split(".");
    expect(verifyReviewerCookieToken(`${Math.floor(t0 / 1000) + 1}.${sig}`, t0 + 1000)).toBe(false);
  });
});

describe("PII safety guard & CSV export", () => {
  it("detects embedded personal CFs while ignoring ordinary Italian words", () => {
    expect(containsEmbeddedPersonalCf("INCARICO RSSMRA80A01F205X TEST")).toBe(true);
    expect(containsEmbeddedPersonalCf("OMOCODIA RSSMRA8LA01F205X")).toBe(true);
    expect(containsEmbeddedPersonalCf("INFRASTRUTTURE09")).toBe(false);
    expect(containsEmbeddedPersonalCf("CONSOLIDAMENTOSTRUTTURALE")).toBe(false);
    expect(containsEmbeddedPersonalCf("PERSON_a1b2c3d4e5 [SOLE TRADER — REDACTED]")).toBe(false);
  });

  it("sanitizes spreadsheet formulas, strips hidden C2, and omits reviews when includeReviews=false", () => {
    expect(sanitizeCsvCell('=HYPERLINK("http://evil")')).toBe(
      `"'=HYPERLINK(""http://evil"")"`,
    );
    expect(sanitizeCsvCell("+cmd|'/C calc'!A0")).toBe("'+cmd|'/C calc'!A0");

    const tender = makeSampleTender({
      uiRuleIds: ["C1_SINGLE_OFFER_ATTR", "C2_ALL_BUT_ONE_EXCLUDED", "C3_SHORT_WINDOW_OPEN_RESTRICTED"],
      reviewCase: {
        id: "rc_1",
        cig: "B0ACFF0E40",
        scopeKey: "official",
        status: "ESCALATE_AUDIT",
        reasonCode: "COOCCURRING_SHORT_WINDOW_SINGLE_OFFER",
        benignChecks: [],
        notes: "Private official audit note",
        actorLabel: "reviewer",
        createdAt: "2024-05-01T00:00:00.000Z",
        updatedAt: "2024-05-01T00:00:00.000Z",
      },
    });

    const publicCsv = buildTriageCsv([tender], { includeReviews: false });
    expect(publicCsv).toContain("CC BY-SA 4.0 (ANAC)");
    expect(publicCsv).not.toContain("C2_ALL_BUT_ONE_EXCLUDED");
    expect(publicCsv).not.toContain("ESCALATE_AUDIT");
    expect(publicCsv).not.toContain("Private official audit note");
    expect(() => assertZeroPersonalCfLeak(publicCsv, "test")).not.toThrow();

    const authCsv = buildTriageCsv([tender], { includeReviews: true });
    expect(authCsv).toContain("ESCALATE_AUDIT");
    expect(authCsv).toContain("Private official audit note");
  });

  it("aborts CSV export if an unmasked personal CF is detected", () => {
    expect(() =>
      buildTriageCsv([
        makeSampleTender({
          oggettoLotto: "LEAKED CF RSSMRA80A01F205X",
        }),
      ]),
    ).toThrow(PiiLeakError);
  });
});
