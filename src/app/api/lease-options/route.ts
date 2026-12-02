import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { apiErrors, jsonOk, runApi } from "@/lib/http";
import { getLeaseOptions } from "@/lib/lease-service";
import { uuidSchema } from "@/lib/validation";

export async function GET(request: NextRequest) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const organizationId = request.nextUrl.searchParams.get("organizationId");

    if (!organizationId) {
      throw apiErrors.badRequest("`organizationId` query parameter is required");
    }

    const orgId = uuidSchema.parse(organizationId);
    return jsonOk(await getLeaseOptions(ctx, orgId));
  });
}
