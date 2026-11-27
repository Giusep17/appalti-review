import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
import { PUBLIC_CACHE_CONTROL } from "@/lib/http-cache";
import { getRepository } from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const repo = getRepository();
    const [payload, withheld] = await Promise.all([repo.getLineage(), repo.getPrivacySummary()]);
    // Lineage and the withheld counts are identical for every caller: always CDN-cacheable
    return NextResponse.json(
      { ...payload, privacy: { naturalPersonFlagsWithheld: true, ...withheld } },
      { headers: { "Cache-Control": PUBLIC_CACHE_CONTROL } },
    );
  } catch (err) {
    return handleApiError(err);
  }
}
