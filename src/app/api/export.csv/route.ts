import { NextResponse } from "next/server";
import { resolveAuthFromRequest } from "@/lib/auth";
import { ANAC_LICENCE } from "@/lib/constants";
import { buildTriageCsv } from "@/lib/csv-export";
import { handleApiError } from "@/lib/errors";
import { cacheHeadersFor } from "@/lib/http-cache";
import { privacyOptionsFor } from "@/lib/privacy";
import { getRepository } from "@/lib/repository";
import { QueueQuerySchema } from "@/lib/review-workflow";

export const dynamic = "force-dynamic";

const MAX_EXPORT_ROWS = 5000;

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
            "Public read-only exports do not include review dispositions. Start a sandbox session or authenticate with the reviewer passcode first.",
        },
        { status: 401 },
      );
    }

    const repo = getRepository();
    const rows = await repo.exportQueueRows(
      query,
      auth.scopeKey,
      MAX_EXPORT_ROWS,
      privacyOptionsFor(auth),
    );
    const csv = buildTriageCsv(rows, { includeReviews: auth.canReadReviews });

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="appalti-review-lombardia-2024-triage.csv"',
        ...cacheHeadersFor(auth),
        "X-Data-Licence": ANAC_LICENCE,
        Link: '<https://creativecommons.org/licenses/by-sa/4.0/>; rel="license"',
        "X-Export-Row-Count": String(rows.length),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
