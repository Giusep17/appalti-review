import { describe, expect, it } from "vitest";
import { buildTriageCsv, sanitizeCsvCell } from "../csv-export";
import { assertZeroPersonalCfLeak, containsEmbeddedPersonalCf, PiiLeakError } from "../pii-guard";
import {
  CreateReviewTransitionSchema,
  isValidReviewTransition,
  QueueQuerySchema,
} from "../review-workflow";
import type { QueueTenderItem } from "../types";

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

describe("review state machine & Zod validation", () => {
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

  it("requires valid structured reasonCode for dispositions and rejects mismatches", () => {
    // Missing reasonCode on ESCALATE_AUDIT -> fails
    const missingReason = CreateReviewTransitionSchema.safeParse({
      cig: "b0acff0e40",
      toStatus: "ESCALATE_AUDIT",
    });
    expect(missingReason.success).toBe(false);

    // Reason code from DISMISSED_BENIGN used on ESCALATE_AUDIT -> fails
    const wrongCode = CreateReviewTransitionSchema.safeParse({
      cig: "B0ACFF0E40",
      toStatus: "ESCALATE_AUDIT",
      reasonCode: "SOURCE_CONFLICT_FALSE_SINGLE_BID",
    });
    expect(wrongCode.success).toBe(false);

    // Valid escalation with uppercase normalization
    const validEscalate = CreateReviewTransitionSchema.safeParse({
      cig: "b0acff0e40",
      toStatus: "ESCALATE_AUDIT",
      reasonCode: "COOCCURRING_SHORT_WINDOW_SINGLE_OFFER",
      notes: "13d open window below 15d reduced minimum + corroborated single offer.",
    });
    expect(validEscalate.success).toBe(true);
    if (validEscalate.success) {
      expect(validEscalate.data.cig).toBe("B0ACFF0E40");
    }

    // OTHER_BENIGN_VERIFIED requires notes >= 5 chars
    const shortNote = CreateReviewTransitionSchema.safeParse({
      cig: "B0D35C06FD",
      toStatus: "DISMISSED_BENIGN",
      reasonCode: "OTHER_BENIGN_VERIFIED",
      notes: "ok",
    });
    expect(shortNote.success).toBe(false);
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

describe("PII safety guard & CSV export", () => {
  it("detects embedded personal CFs while ignoring ordinary Italian words", () => {
    expect(containsEmbeddedPersonalCf("INCARICO RSSMRA80A01F205X TEST")).toBe(true);
    expect(containsEmbeddedPersonalCf("OMOCODIA RSSMRA8LA01F205X")).toBe(true);
    expect(containsEmbeddedPersonalCf("INFRASTRUTTURE09")).toBe(false);
    expect(containsEmbeddedPersonalCf("CONSOLIDAMENTOSTRUTTURALE")).toBe(false);
    expect(containsEmbeddedPersonalCf("PERSON_a1b2c3d4e5 [SOLE TRADER — REDACTED]")).toBe(false);
  });

  it("sanitizes spreadsheet formula prefixes and strips hidden C2 rules", () => {
    expect(sanitizeCsvCell("=HYPERLINK(\"http://evil\")")).toBe("\"'=HYPERLINK(\"\"http://evil\"\")\"");
    expect(sanitizeCsvCell("+cmd|'/C calc'!A0")).toBe("'+cmd|'/C calc'!A0");

    const csv = buildTriageCsv([
      makeSampleTender({
        uiRuleIds: ["C1_SINGLE_OFFER_ATTR", "C2_ALL_BUT_ONE_EXCLUDED", "C3_SHORT_WINDOW_OPEN_RESTRICTED"],
      }),
    ]);
    expect(csv).toContain("CC BY-SA 4.0 (ANAC)");
    expect(csv).toContain("2026-11-03");
    expect(csv).not.toContain("C2_ALL_BUT_ONE_EXCLUDED");
    expect(() => assertZeroPersonalCfLeak(csv, "test")).not.toThrow();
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
