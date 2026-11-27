import { NextResponse } from "next/server";
import { resolveAuthFromRequest } from "@/lib/auth";
import { ANALYTIC_CUTOFF_LABEL, ANAC_LICENCE, CUP_TAG_AS_OF_DATE } from "@/lib/constants";
import { handleApiError } from "@/lib/errors";
import { cacheHeadersFor } from "@/lib/http-cache";
import { privacyOptionsFor } from "@/lib/privacy";
import { getRepository } from "@/lib/repository";
import { QueueQuerySchema } from "@/lib/review-workflow";
import type { QueueResponsePayload } from "@/lib/types";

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
    const query = QueueQuerySchema.parse(searchParamsToObject(request.url));

    if (!auth.canReadReviews && query.reviewStatus !== "ALL") {
      return NextResponse.json(
        {
          error: "REVIEW_SCOPE_REQUIRED",
          message:
            "Public read-only view does not expose review dispositions. Start a sandbox session or authenticate with the reviewer passcode to filter by reviewStatus.",
        },
        { status: 401 },
      );
    }

    const repo = getRepository();
    const privacy = privacyOptionsFor(auth);
    const [{ items, total }, withheld] = await Promise.all([
      repo.queryQueue(query, auth.scopeKey, privacy),
      repo.getPrivacySummary(),
    ]);

    const payload: QueueResponsePayload = {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      scope: {
        mode: auth.mode,
        scopeType: auth.scopeType,
        canWrite: auth.canWrite,
        canReadReviews: auth.canReadReviews,
      },
      provenance: {
        licence: ANAC_LICENCE,
        analyticCutoff: ANALYTIC_CUTOFF_LABEL,
        cupTagAsOfDate: CUP_TAG_AS_OF_DATE,
        c2HiddenFromUi: true,
      },
      privacy: { naturalPersonFlagsWithheld: privacy.withholdNaturalPersonFlags, ...withheld },
    };
    return NextResponse.json(payload, { headers: cacheHeadersFor(auth) });
  } catch (err) {
    return handleApiError(err);
  }
}
