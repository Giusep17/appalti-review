import crypto from "node:crypto";

export type AuthMode = "READ_ONLY" | "PASSCODE" | "SANDBOX";
export type ScopeType = "official" | "sandbox";

export interface AuthContext {
  mode: AuthMode;
  canWrite: boolean;
  scopeKey: string;
  scopeType: ScopeType;
  actorLabel: string;
  passcodeConfigured: boolean;
}

export const REVIEWER_COOKIE_NAME = "appalti_reviewer_auth";
export const SANDBOX_COOKIE_NAME = "appalti_sandbox_session";
export const REVIEWER_PASSCODE_HEADER = "x-reviewer-passcode";

const SANDBOX_TOKEN_REGEX = /^sandbox_[a-f0-9]{32}$/;

function getConfiguredPasscode(): string {
  return (process.env.REVIEWER_PASSCODE ?? "").trim();
}

export function isPasscodeConfigured(): boolean {
  return getConfiguredPasscode().length > 0;
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Perform a dummy comparison to keep timing uniform across mismatched lengths
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyReviewerPasscode(candidate: string | null | undefined): boolean {
  const configured = getConfiguredPasscode();
  if (!configured || !candidate) return false;
  return timingSafeEqualStrings(candidate.trim(), configured);
}

export function deriveReviewerCookieToken(passcode: string): string {
  return crypto
    .createHash("sha256")
    .update(`appalti-review-passcode-cookie:v1:${passcode.trim()}`)
    .digest("hex");
}

export function verifyReviewerCookieToken(token: string | undefined): boolean {
  const configured = getConfiguredPasscode();
  if (!configured || !token) return false;
  const expected = deriveReviewerCookieToken(configured);
  return timingSafeEqualStrings(token.trim(), expected);
}

export function generateSandboxToken(): string {
  return `sandbox_${crypto.randomBytes(16).toString("hex")}`;
}

export function isValidSandboxToken(token: string | undefined): token is string {
  return Boolean(token && SANDBOX_TOKEN_REGEX.test(token));
}

export function parseCookieHeader(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function resolveAuthFromRequest(request: Request): AuthContext {
  const passcodeConfigured = isPasscodeConfigured();
  const headerPasscode = request.headers.get(REVIEWER_PASSCODE_HEADER);
  if (verifyReviewerPasscode(headerPasscode)) {
    return {
      mode: "PASSCODE",
      canWrite: true,
      scopeKey: "official",
      scopeType: "official",
      actorLabel: "reviewer",
      passcodeConfigured,
    };
  }

  const cookies = parseCookieHeader(request.headers.get("cookie"));
  if (verifyReviewerCookieToken(cookies[REVIEWER_COOKIE_NAME])) {
    return {
      mode: "PASSCODE",
      canWrite: true,
      scopeKey: "official",
      scopeType: "official",
      actorLabel: "reviewer",
      passcodeConfigured,
    };
  }

  const sandboxToken = cookies[SANDBOX_COOKIE_NAME];
  if (isValidSandboxToken(sandboxToken)) {
    return {
      mode: "SANDBOX",
      canWrite: true,
      scopeKey: sandboxToken,
      scopeType: "sandbox",
      actorLabel: "sandbox-analyst",
      passcodeConfigured,
    };
  }

  return {
    mode: "READ_ONLY",
    canWrite: false,
    scopeKey: "official",
    scopeType: "official",
    actorLabel: "public-readonly",
    passcodeConfigured,
  };
}

export function buildCookieAttributes(maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function formatSetCookie(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${encodeURIComponent(value)}; ${buildCookieAttributes(maxAgeSeconds)}`;
}
