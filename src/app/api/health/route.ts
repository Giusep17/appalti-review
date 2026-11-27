import { NextResponse } from "next/server";
import { ANALYTIC_CUTOFF_LABEL, ANAC_LICENCE, CUP_TAG_AS_OF_DATE } from "@/lib/constants";
import { handleApiError } from "@/lib/errors";
import { getRepository } from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const repo = getRepository();
    const db = await repo.healthCheck();
    return NextResponse.json({
      status: db.ok ? "ok" : "degraded",
      tenders: db.tenderCount,
      metadataArtifacts: db.artifactCount,
      licence: ANAC_LICENCE,
      analyticCutoff: ANALYTIC_CUTOFF_LABEL,
      cupTagAsOfDate: CUP_TAG_AS_OF_DATE,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return handleApiError(err);
  }
}
