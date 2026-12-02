import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { apiErrors, jsonOk, runApi } from "@/lib/http";
import { getCollectionsReport } from "@/lib/report-service";
import { monthSchema } from "@/lib/validation";

export async function GET(request: NextRequest) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const searchParams = request.nextUrl.searchParams;
    const fromRaw = searchParams.get("from");
    const toRaw = searchParams.get("to");
    const organizationId = searchParams.get("organizationId") ?? undefined;

    if (!fromRaw || !toRaw) {
      throw apiErrors.badRequest("`from` and `to` query parameters are required");
    }

    const from = monthSchema.safeParse(fromRaw);
    const to = monthSchema.safeParse(toRaw);
    if (!from.success || !to.success) {
      throw apiErrors.badRequest("`from` and `to` must use YYYY-MM format");
    }

    const report = await getCollectionsReport(
      ctx,
      from.data,
      to.data,
      organizationId,
    );
    return jsonOk(report);
  });
}
