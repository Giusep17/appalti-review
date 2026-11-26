import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/errors";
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
    const query = BuyersQuerySchema.parse(searchParamsToObject(request.url));
    const repo = getRepository();
    const payload = await repo.queryBuyers(query);
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
