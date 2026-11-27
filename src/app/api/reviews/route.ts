import { NextResponse } from "next/server";
import { resolveAuthFromRequest } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { CACHE_VARY, PRIVATE_CACHE_CONTROL } from "@/lib/http-cache";
import { getRepository } from "@/lib/repository";
import { readJsonBodyWithLimit } from "@/lib/request-body";
import {
  CreateReviewTransitionSchema,
  ReviewsQuerySchema,
} from "@/lib/review-workflow";

export const dynamic = "force-dynamic";

function searchParamsToObject(url: string): Record<string, string> {
  const parsedUrl = new URL(url);
  const out: Record<string, string> = {};
  for (const [k, v] of parsedUrl.searchParams.entries()) {
    if (v !== "") out[k] = v;
  }
  return out;
}

export async function GET(request: Request) {
  try {
    const auth = resolveAuthFromRequest(request);
    const query = ReviewsQuerySchema.parse(searchParamsToObject(request.url));
    const repo = getRepository();
    const result = await repo.listReviews(query, auth.scopeKey);
    return NextResponse.json({
      ...result,
      scope: {
        mode: auth.mode,
        scopeType: auth.scopeType,
        canWrite: auth.canWrite,
        canReadReviews: auth.canReadReviews,
      },
    }, { headers: { "Cache-Control": PRIVATE_CACHE_CONTROL, Vary: CACHE_VARY } });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = resolveAuthFromRequest(request);
    if (!auth.canWrite || auth.mode === "READ_ONLY" || auth.scopeKey === null) {
      return NextResponse.json(
        {
          error: "WRITE_UNAUTHORIZED",
          message:
            "Public view is read-only. Unlock writeback with the reviewer passcode (x-reviewer-passcode header or session login) or start an isolated per-session sandbox via POST /api/auth/session.",
        },
        { status: 401 },
      );
    }

    const rawBody = await readJsonBodyWithLimit(request);
    const input = CreateReviewTransitionSchema.parse(rawBody);
    const repo = getRepository();

    const result = await repo.applyReviewTransition({
      input,
      scopeKey: auth.scopeKey,
      actorMode: auth.mode,
      actorLabel: auth.actorLabel,
    });

    return NextResponse.json(
      {
        ...result,
        scope: {
          mode: auth.mode,
          scopeType: auth.scopeType,
          canWrite: auth.canWrite,
          canReadReviews: auth.canReadReviews,
        },
      },
      { status: 201 },
    );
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
