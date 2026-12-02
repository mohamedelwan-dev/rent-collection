import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { createGatewayBill } from "@/lib/gateway-service";
import { jsonOk, readJsonBody, runApi } from "@/lib/http";
import { createGatewayBillSchema } from "@/lib/validation";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ leaseId: string }> },
) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const { leaseId } = await context.params;
    const input = createGatewayBillSchema.parse(await readJsonBody(request));
    const result = await createGatewayBill(ctx, leaseId, input.invoiceId);
    return jsonOk(result, result.created ? 201 : 200);
  });
}
