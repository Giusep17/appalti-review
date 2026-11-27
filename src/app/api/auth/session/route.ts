import { NextResponse } from "next/server";
import {
  checkPasscodeRateLimit,
  clearPasscodeFailures,
  formatSetCookie,
  generateSandboxToken,
  getClientRateLimitKey,
  isPasscodeConfigured,
  issueReviewerSessionToken,
  MIN_PASSCODE_LENGTH,
  recordPasscodeFailure,
  resolveAuthFromRequest,
  REVIEWER_COOKIE_NAME,
  SANDBOX_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  verifyReviewerPasscode,
} from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { CACHE_VARY, PRIVATE_CACHE_CONTROL } from "@/lib/http-cache";
import { getRepository } from "@/lib/repository";
import { readJsonBodyWithLimit } from "@/lib/request-body";
import { AuthSessionBodySchema } from "@/lib/review-workflow";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = resolveAuthFromRequest(request);
  return NextResponse.json({
    mode: auth.mode,
    canWrite: auth.canWrite,
    canReadReviews: auth.canReadReviews,
    scopeType: auth.scopeType,
    actorLabel: auth.actorLabel,
    passcodeConfigured: auth.passcodeConfigured,
  }, { headers: { "Cache-Control": PRIVATE_CACHE_CONTROL, Vary: CACHE_VARY } });
}

export async function POST(request: Request) {
  try {
    const rawBody = await readJsonBodyWithLimit(request);
    const parsed = AuthSessionBodySchema.parse(rawBody);

    if (parsed.mode === "passcode") {
      if (!isPasscodeConfigured()) {
        return NextResponse.json(
          {
            error: "PASSCODE_NOT_CONFIGURED",
            message: `Shared reviewer passcode is disabled unless REVIEWER_PASSCODE is configured with at least ${MIN_PASSCODE_LENGTH} high-entropy characters. Use sandbox mode for isolated session writeback.`,
          },
          { status: 503 },
        );
      }

      const clientKey = getClientRateLimitKey(request);
      const rateLimit = checkPasscodeRateLimit(clientKey);
      if (!rateLimit.allowed) {
        return NextResponse.json(
          {
            error: "RATE_LIMITED",
            message: `Too many failed passcode attempts. Try again in ${rateLimit.retryAfterSec} seconds.`,
          },
          {
            status: 429,
            headers: { "Retry-After": String(rateLimit.retryAfterSec) },
          },
        );
      }

      if (!verifyReviewerPasscode(parsed.passcode)) {
        recordPasscodeFailure(clientKey);
        return NextResponse.json(
          {
            error: "INVALID_PASSCODE",
            message: "Invalid reviewer passcode",
          },
          { status: 401 },
        );
      }

      clearPasscodeFailures(clientKey);
      const token = issueReviewerSessionToken(parsed.passcode);
      const res = NextResponse.json({
        mode: "PASSCODE",
        canWrite: true,
        canReadReviews: true,
        scopeType: "official",
        actorLabel: "reviewer",
        passcodeConfigured: true,
      });
      res.headers.append(
        "Set-Cookie",
        formatSetCookie(REVIEWER_COOKIE_NAME, token, SESSION_TTL_SECONDS),
      );
      res.headers.append("Set-Cookie", formatSetCookie(SANDBOX_COOKIE_NAME, "", 0));
      return res;
    }

    // Per-session sandbox cookie mode: opportunistically purge >7-day expired sandbox rows
    try {
      await getRepository().purgeExpiredSandboxData();
    } catch {
      // Best-effort retention purge must not block sandbox session creation
    }

    const sandboxToken = generateSandboxToken();
    const res = NextResponse.json({
      mode: "SANDBOX",
      canWrite: true,
      canReadReviews: true,
      scopeType: "sandbox",
      actorLabel: "sandbox-analyst",
      passcodeConfigured: isPasscodeConfigured(),
    });
    res.headers.append(
      "Set-Cookie",
      formatSetCookie(SANDBOX_COOKIE_NAME, sandboxToken, SESSION_TTL_SECONDS),
    );
    res.headers.append("Set-Cookie", formatSetCookie(REVIEWER_COOKIE_NAME, "", 0));
    return res;
  } catch (err) {
    if (err instanceof SyntaxError) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "Invalid JSON request body" },
        { status: 400 },
      );
    }
    return handleApiError(err);
  }
}

export async function DELETE() {
  const res = NextResponse.json({
    mode: "READ_ONLY",
    canWrite: false,
    canReadReviews: false,
    scopeType: "none",
    actorLabel: "public-readonly",
    passcodeConfigured: isPasscodeConfigured(),
  });
  res.headers.append("Set-Cookie", formatSetCookie(REVIEWER_COOKIE_NAME, "", 0));
  res.headers.append("Set-Cookie", formatSetCookie(SANDBOX_COOKIE_NAME, "", 0));
  return res;
}
