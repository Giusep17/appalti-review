/**
 * Runtime PII safety guard for API payloads and CSV exports.
 * Mirrors the Italian Codice Fiscale detection rules from `pipeline/pii.py`
 * (including omocodia substitutions and check-character verification to prevent
 * false positives on concatenated Italian words).
 */

const CF_UNANCHORED_REGEX =
  /[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]/g;

const ODD_WEIGHTS: Record<string, number> = {
  "0": 1, "1": 0, "2": 5, "3": 7, "4": 9, "5": 13, "6": 15, "7": 17, "8": 19, "9": 21,
  A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21,
  K: 2, L: 4, M: 18, N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14,
  U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23,
};

const EVEN_WEIGHTS: Record<string, number> = {
  "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
  A: 0, B: 1, C: 2, D: 3, E: 4, F: 5, G: 6, H: 7, I: 8, J: 9,
  K: 10, L: 11, M: 12, N: 13, O: 14, P: 15, Q: 16, R: 17, S: 18, T: 19,
  U: 20, V: 21, W: 22, X: 23, Y: 24, Z: 25,
};

export function hasValidItalianCfChecksum(code: string): boolean {
  const s = code.trim().toUpperCase();
  if (s.length !== 16) return false;
  let total = 0;
  for (let i = 0; i < 15; i++) {
    const ch = s[i];
    const weight = i % 2 === 0 ? ODD_WEIGHTS[ch] : EVEN_WEIGHTS[ch];
    if (weight === undefined) return false;
    total += weight;
  }
  const expected = String.fromCharCode("A".charCodeAt(0) + (total % 26));
  return s[15] === expected;
}

export function containsEmbeddedPersonalCf(text: string): boolean {
  if (!text) return false;
  const upper = text.toUpperCase();
  CF_UNANCHORED_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CF_UNANCHORED_REGEX.exec(upper)) !== null) {
    const candidate = match[0];
    const hasDigit = /\d/.test(candidate);
    if (hasDigit || hasValidItalianCfChecksum(candidate)) {
      return true;
    }
  }
  return false;
}

export class PiiLeakError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PiiLeakError";
  }
}

export function assertZeroPersonalCfLeak(text: string, contextLabel: string): void {
  if (containsEmbeddedPersonalCf(text)) {
    throw new PiiLeakError(`PII safety guard blocked unmasked personal CF in ${contextLabel}`);
  }
}
