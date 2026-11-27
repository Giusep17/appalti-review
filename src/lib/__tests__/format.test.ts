import { describe, expect, it } from "vitest";
import {
  C1_BADGE_DISPLAY,
  C3_TIER_DISPLAY,
  D2_STATUS_DISPLAY,
  formatEur,
  formatPct,
  RULE_DISPLAY,
} from "../format";
import { ATTRIBUTE_RULE_IDS, UI_VISIBLE_RULE_IDS } from "../constants";
import { BENIGN_CHECK_LABELS, QueueQuerySchema, REASON_CODE_LABELS } from "../review-workflow";

describe("UI display rules & formatting hygiene", () => {
  it("never exposes C2_ALL_BUT_ONE_EXCLUDED in UI rule display metadata", () => {
    expect(RULE_DISPLAY["C2_ALL_BUT_ONE_EXCLUDED"]).toBeUndefined();
  });

  it("never uses the word 'breach' in any UI indicator, tier, reason, or checklist copy", () => {
    const allStrings = [
      ...Object.values(RULE_DISPLAY).flatMap((v) => [v.label, v.shortLabel, v.description]),
      ...Object.values(C1_BADGE_DISPLAY).map((v) => v.label),
      ...Object.values(C3_TIER_DISPLAY).flatMap((v) => [v.label, v.shortLabel]),
      ...Object.values(D2_STATUS_DISPLAY).flatMap((v) => [v.label, v.shortLabel]),
      ...Object.values(REASON_CODE_LABELS),
      ...Object.values(BENIGN_CHECK_LABELS),
    ];
    for (const text of allStrings) {
      expect(text.toLowerCase()).not.toContain("breach");
    }
  });

  it("explicitly surfaces D2 NOT_EVALUABLE wording and formats EUR/percent cleanly", () => {
    expect(D2_STATUS_DISPLAY.NOT_EVALUABLE.label).toContain("no prior 2024 award");
    expect(C3_TIER_DISPLAY.MODERATE.label).toContain("below 30-day reference");
    expect(formatEur(null)).toBe("—");
    expect(formatPct(0.1315)).toBe("13.2%");
  });
});

describe("Methodology honesty: D2 split/rotation, families, E1, C1 conflict", () => {
  it("has a display spec for every UI-visible rule id", () => {
    for (const ruleId of UI_VISIBLE_RULE_IDS) {
      expect(RULE_DISPLAY[ruleId], ruleId).toBeDefined();
    }
  });

  it("labels D2 as SPLIT (<= 7d) vs ROTATION (> 30d) and exposes the 8-30d neutral band", () => {
    expect(RULE_DISPLAY.D2A_SPLIT_VERIFIED_CPV.label).toContain("D2-SPLIT");
    expect(RULE_DISPLAY.D2A_SPLIT_VERIFIED_CPV.description).toContain("Art. 50");
    expect(RULE_DISPLAY.D2A_ROTATION_VERIFIED_CPV.label).toContain("D2-ROTATION");
    expect(RULE_DISPLAY.D2A_ROTATION_VERIFIED_CPV.description).toContain("30 days");
    expect(D2_STATUS_DISPLAY.SAME_SUPPLIER_8_30D.label).toContain("not flagged");
    expect(D2_STATUS_DISPLAY.SAME_SUPPLIER_LE7D.label).toContain("D2-SPLIT");
    expect(QueueQuerySchema.parse({ d2Status: "SAME_SUPPLIER_8_30D" }).d2Status).toBe(
      "SAME_SUPPLIER_8_30D",
    );
  });

  it("never claims converging indicators are independent", () => {
    expect(REASON_CODE_LABELS.MULTIPLE_CONVERGING_INDICATORS.toLowerCase()).not.toContain("independent");
    expect(REASON_CODE_LABELS.MULTIPLE_CONVERGING_INDICATORS).toContain("distinct indicator families");
  });

  it("treats single variants and unresolved offer-count conflicts as attributes, not flags", () => {
    expect(ATTRIBUTE_RULE_IDS.has("E1_SINGLE_VARIANT_ATTR")).toBe(true);
    expect(RULE_DISPLAY.E1_POST_AWARD_VARIANT.description).toContain("secondary");
    expect(RULE_DISPLAY.C1_SOURCE_CONFLICT_UNRESOLVED.description).toContain("withheld");
  });
});
