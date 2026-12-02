import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { jsonOk, readJsonBody, runApi } from "@/lib/http";
import { createLease, listLeases } from "@/lib/lease-service";
import { createLeaseSchema } from "@/lib/validation";

export async function GET(request: NextRequest) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const organizationId =
      request.nextUrl.searchParams.get("organizationId") ?? undefined;
    return jsonOk(await listLeases(ctx, organizationId));
  });
}

export async function POST(request: NextRequest) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const input = createLeaseSchema.parse(await readJsonBody(request));
    const result = await createLease(ctx, input);
    return jsonOk(result, 201);
  });
}
