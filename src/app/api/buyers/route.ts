import { NextResponse } from "next/server";
import { resolveAuthFromRequest } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";
import { cacheHeadersFor } from "@/lib/http-cache";
import { privacyOptionsFor } from "@/lib/privacy";
import { getRepository } from "@/lib/repository";
import { BuyersQuerySchema } from "@/lib/review-workflow";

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
    const query = BuyersQuerySchema.parse(searchParamsToObject(request.url));
    const repo = getRepository();
    const privacy = privacyOptionsFor(auth);
    const [payload, withheld] = await Promise.all([
      repo.queryBuyers(query, privacy),
      repo.getPrivacySummary(),
    ]);
    return NextResponse.json(
      {
        ...payload,
        privacy: { naturalPersonFlagsWithheld: privacy.withholdNaturalPersonFlags, ...withheld },
      },
      { headers: cacheHeadersFor(auth) },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
