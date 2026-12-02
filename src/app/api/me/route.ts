import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { jsonOk, runApi } from "@/lib/http";
import { getSessionSummary } from "@/lib/session-service";

export async function GET(request: NextRequest) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    return jsonOk(await getSessionSummary(ctx));
  });
}
