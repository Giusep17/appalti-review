import { NextResponse } from "next/server";
import { resolveAuthFromRequest } from "@/lib/auth";
import { ANALYTIC_CUTOFF_LABEL, ANAC_LICENCE, CUP_TAG_AS_OF_DATE } from "@/lib/constants";
import { handleApiError } from "@/lib/errors";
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
    const repo = getRepository();
    const { items, total } = await repo.queryQueue(query, auth.scopeKey);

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
      },
      provenance: {
        licence: ANAC_LICENCE,
        analyticCutoff: ANALYTIC_CUTOFF_LABEL,
        cupTagAsOfDate: CUP_TAG_AS_OF_DATE,
        c2HiddenFromUi: true,
      },
    };
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
