import { describe, expect, it } from "vitest";
import {
  C1_BADGE_DISPLAY,
  C3_TIER_DISPLAY,
  D2_STATUS_DISPLAY,
  formatEur,
  formatPct,
  RULE_DISPLAY,
} from "../format";
import { BENIGN_CHECK_LABELS, REASON_CODE_LABELS } from "../review-workflow";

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
