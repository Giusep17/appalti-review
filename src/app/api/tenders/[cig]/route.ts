import { NextResponse } from "next/server";
import { resolveAuthFromRequest } from "@/lib/auth";
import { handleApiError, PrivacyWithheldError, TenderNotFoundError } from "@/lib/errors";
import { cacheHeadersFor } from "@/lib/http-cache";
import { isNaturalPersonFlagged, privacyOptionsFor } from "@/lib/privacy";
import { getRepository } from "@/lib/repository";
import { CigSchema } from "@/lib/review-workflow";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ cig: string }> },
) {
  try {
    const auth = resolveAuthFromRequest(request);
    const { cig: rawCig } = await context.params;
    const cig = CigSchema.parse(rawCig);

    const repo = getRepository();
    const detail = await repo.getTenderDetail(cig, auth.scopeKey);
    if (!detail) {
      throw new TenderNotFoundError(cig);
    }
    if (privacyOptionsFor(auth).withholdNaturalPersonFlags && isNaturalPersonFlagged(detail.tender)) {
      throw new PrivacyWithheldError(cig);
    }

    return NextResponse.json({
      ...detail,
      scope: {
        mode: auth.mode,
        scopeType: auth.scopeType,
        canWrite: auth.canWrite,
        canReadReviews: auth.canReadReviews,
      },
    }, { headers: cacheHeadersFor(auth) });
  } catch (err) {
    return handleApiError(err);
  }
}
