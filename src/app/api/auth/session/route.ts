import { NextResponse } from "next/server";
import {
  deriveReviewerCookieToken,
  formatSetCookie,
  generateSandboxToken,
  isPasscodeConfigured,
  resolveAuthFromRequest,
  REVIEWER_COOKIE_NAME,
  SANDBOX_COOKIE_NAME,
  verifyReviewerPasscode,
} from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { AuthSessionBodySchema } from "@/lib/review-workflow";

export const dynamic = "force-dynamic";

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

export async function GET(request: Request) {
  const auth = resolveAuthFromRequest(request);
  return NextResponse.json({
    mode: auth.mode,
    canWrite: auth.canWrite,
    scopeType: auth.scopeType,
    actorLabel: auth.actorLabel,
    passcodeConfigured: auth.passcodeConfigured,
  });
}

export async function POST(request: Request) {
  try {
    const rawBody: unknown = await request.json();
    const parsed = AuthSessionBodySchema.parse(rawBody);

    if (parsed.mode === "passcode") {
      if (!isPasscodeConfigured()) {
        return NextResponse.json(
          {
            error: "PASSCODE_NOT_CONFIGURED",
            message:
              "Shared reviewer passcode is not configured on this deployment. Use sandbox mode for isolated session writeback.",
          },
          { status: 503 },
        );
      }

      if (!verifyReviewerPasscode(parsed.passcode)) {
        return NextResponse.json(
          {
            error: "INVALID_PASSCODE",
            message: "Invalid reviewer passcode",
          },
          { status: 401 },
        );
      }

      const token = deriveReviewerCookieToken(parsed.passcode);
      const res = NextResponse.json({
        mode: "PASSCODE",
        canWrite: true,
        scopeType: "official",
        actorLabel: "reviewer",
        passcodeConfigured: true,
      });
      res.headers.append("Set-Cookie", formatSetCookie(REVIEWER_COOKIE_NAME, token, SESSION_MAX_AGE_SECONDS));
      res.headers.append("Set-Cookie", formatSetCookie(SANDBOX_COOKIE_NAME, "", 0));
      return res;
    }

    // Per-session sandbox cookie mode (isolated writes scoped to random session token)
    const sandboxToken = generateSandboxToken();
    const res = NextResponse.json({
      mode: "SANDBOX",
      canWrite: true,
      scopeType: "sandbox",
      actorLabel: "sandbox-analyst",
      passcodeConfigured: isPasscodeConfigured(),
    });
    res.headers.append(
      "Set-Cookie",
      formatSetCookie(SANDBOX_COOKIE_NAME, sandboxToken, SESSION_MAX_AGE_SECONDS),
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
    scopeType: "official",
    actorLabel: "public-readonly",
    passcodeConfigured: isPasscodeConfigured(),
  });
  res.headers.append("Set-Cookie", formatSetCookie(REVIEWER_COOKIE_NAME, "", 0));
  res.headers.append("Set-Cookie", formatSetCookie(SANDBOX_COOKIE_NAME, "", 0));
  return res;
}
