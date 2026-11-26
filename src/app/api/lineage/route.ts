import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
import { getRepository } from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const repo = getRepository();
    const payload = await repo.getLineage();
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
