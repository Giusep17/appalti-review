import crypto from "node:crypto";
import { SANDBOX_RETENTION_DAYS } from "./constants";

export type AuthMode = "READ_ONLY" | "PASSCODE" | "SANDBOX";
export type ScopeType = "none" | "official" | "sandbox";

export interface AuthContext {
  mode: AuthMode;
  canWrite: boolean;
  canReadReviews: boolean;
  scopeKey: string | null;
  scopeType: ScopeType;
  actorLabel: string;
  passcodeConfigured: boolean;
}

export const REVIEWER_COOKIE_NAME = "appalti_reviewer_auth";
export const SANDBOX_COOKIE_NAME = "appalti_sandbox_session";
export const REVIEWER_PASSCODE_HEADER = "x-reviewer-passcode";

export const MIN_PASSCODE_LENGTH = 32;
export const MIN_PASSCODE_DISTINCT_CHARS = 8;
export const SESSION_TTL_SECONDS = SANDBOX_RETENTION_DAYS * 24 * 60 * 60; // 7 days
const FUTURE_SKEW_SECONDS = 60;

const SANDBOX_TOKEN_REGEX = /^sandbox_[a-f0-9]{32}$/;
const REVIEWER_TOKEN_REGEX = /^(\d{10,12})\.([a-f0-9]{64})$/;

// In-memory sliding-window rate limiter for failed passcode attempts
const MAX_PASSCODE_FAILURES = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const failedAttemptsByClient = new Map<string, number[]>();

function getConfiguredPasscode(): string {
  return (process.env.REVIEWER_PASSCODE ?? "").trim();
}

export function isStrongPasscode(passcode: string): boolean {
  const trimmed = passcode.trim();
  if (trimmed.length < MIN_PASSCODE_LENGTH) return false;
  return new Set(trimmed).size >= MIN_PASSCODE_DISTINCT_CHARS;
}

export function isPasscodeConfigured(): boolean {
  return isStrongPasscode(getConfiguredPasscode());
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyReviewerPasscode(candidate: string | null | undefined): boolean {
  const configured = getConfiguredPasscode();
  if (!isStrongPasscode(configured) || !candidate) return false;
  return timingSafeEqualStrings(candidate.trim(), configured);
}

function signSessionIat(passcode: string, iatSec: number): string {
  return crypto
    .createHmac("sha256", passcode.trim())
    .update(`appalti-review-session:v2:${iatSec}`)
    .digest("hex");
}

/**
 * Issues a signed `iat.HMAC(passcode, iat)` token with a server-side 7-day expiry.
 */
export function issueReviewerSessionToken(
  passcode: string,
  nowMs: number = Date.now(),
): string {
  const iatSec = Math.floor(nowMs / 1000);
  const sig = signSessionIat(passcode, iatSec);
  return `${iatSec}.${sig}`;
}

export function verifyReviewerCookieToken(
  token: string | undefined,
  nowMs: number = Date.now(),
): boolean {
  const configured = getConfiguredPasscode();
  if (!isStrongPasscode(configured) || !token) return false;

  const match = REVIEWER_TOKEN_REGEX.exec(token.trim());
  if (!match) return false;

  const iatSec = Number(match[1]);
  const providedSig = match[2];
  const nowSec = Math.floor(nowMs / 1000);

  if (!Number.isSafeInteger(iatSec)) return false;
  if (iatSec > nowSec + FUTURE_SKEW_SECONDS) return false;
  if (nowSec - iatSec > SESSION_TTL_SECONDS) return false;

  const expectedSig = signSessionIat(configured, iatSec);
  return timingSafeEqualStrings(providedSig, expectedSig);
}

export function generateSandboxToken(): string {
  return `sandbox_${crypto.randomBytes(16).toString("hex")}`;
}

export function isValidSandboxToken(token: string | undefined): token is string {
  return Boolean(token && SANDBOX_TOKEN_REGEX.test(token));
}

export function getClientRateLimitKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local-client";
}

export function checkPasscodeRateLimit(
  clientKey: string,
  nowMs: number = Date.now(),
): { allowed: boolean; retryAfterSec: number } {
  const cutoff = nowMs - RATE_LIMIT_WINDOW_MS;
  const recent = (failedAttemptsByClient.get(clientKey) ?? []).filter((ts) => ts > cutoff);
  if (recent.length === 0) {
    failedAttemptsByClient.delete(clientKey);
    return { allowed: true, retryAfterSec: 0 };
  }
  failedAttemptsByClient.set(clientKey, recent);
  if (recent.length >= MAX_PASSCODE_FAILURES) {
    const oldestInWindow = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + RATE_LIMIT_WINDOW_MS - nowMs) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordPasscodeFailure(clientKey: string, nowMs: number = Date.now()): void {
  const cutoff = nowMs - RATE_LIMIT_WINDOW_MS;
  const recent = (failedAttemptsByClient.get(clientKey) ?? []).filter((ts) => ts > cutoff);
  recent.push(nowMs);
  failedAttemptsByClient.set(clientKey, recent);
}

export function clearPasscodeFailures(clientKey: string): void {
  failedAttemptsByClient.delete(clientKey);
}

export function resetPasscodeRateLimiterForTests(): void {
  failedAttemptsByClient.clear();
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

export function resolveAuthFromRequest(
  request: Request,
  nowMs: number = Date.now(),
): AuthContext {
  const passcodeConfigured = isPasscodeConfigured();
  const headerPasscode = request.headers.get(REVIEWER_PASSCODE_HEADER);
  if (headerPasscode !== null) {
    const clientKey = getClientRateLimitKey(request);
    const limit = checkPasscodeRateLimit(clientKey, nowMs);
    if (limit.allowed && verifyReviewerPasscode(headerPasscode)) {
      clearPasscodeFailures(clientKey);
      return {
        mode: "PASSCODE",
        canWrite: true,
        canReadReviews: true,
        scopeKey: "official",
        scopeType: "official",
        actorLabel: "reviewer",
        passcodeConfigured,
      };
    }
    if (limit.allowed) {
      recordPasscodeFailure(clientKey, nowMs);
    }
  }

  const cookies = parseCookieHeader(request.headers.get("cookie"));
  if (verifyReviewerCookieToken(cookies[REVIEWER_COOKIE_NAME], nowMs)) {
    return {
      mode: "PASSCODE",
      canWrite: true,
      canReadReviews: true,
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
      canReadReviews: true,
      scopeKey: sandboxToken,
      scopeType: "sandbox",
      actorLabel: "sandbox-analyst",
      passcodeConfigured,
    };
  }

  // Public read-only callers get NO review scope (official dispositions & notes stay private).
  return {
    mode: "READ_ONLY",
    canWrite: false,
    canReadReviews: false,
    scopeKey: null,
    scopeType: "none",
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
