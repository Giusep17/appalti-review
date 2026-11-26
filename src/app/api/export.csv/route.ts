import { NextResponse } from "next/server";
import { resolveAuthFromRequest } from "@/lib/auth";
import { ANAC_LICENCE } from "@/lib/constants";
import { buildTriageCsv } from "@/lib/csv-export";
import { handleApiError } from "@/lib/errors";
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
    const repo = getRepository();
    const rows = await repo.exportQueueRows(query, auth.scopeKey, MAX_EXPORT_ROWS);
    const csv = buildTriageCsv(rows);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="appalti-review-lombardia-2024-triage.csv"',
        "Cache-Control": "no-store",
        "X-Data-Licence": ANAC_LICENCE,
        "X-Export-Row-Count": String(rows.length),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
