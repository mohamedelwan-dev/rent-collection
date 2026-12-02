import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { jsonOk, runApi } from "@/lib/http";
import { getLeaseDetail } from "@/lib/lease-service";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ leaseId: string }> },
) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const { leaseId } = await context.params;
    return jsonOk(await getLeaseDetail(ctx, leaseId));
  });
}
