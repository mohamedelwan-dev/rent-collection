import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { jsonOk, readJsonBody, runApi } from "@/lib/http";
import { createPayment } from "@/lib/payment-service";
import { createPaymentSchema } from "@/lib/validation";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ leaseId: string }> },
) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const { leaseId } = await context.params;
    const input = createPaymentSchema.parse(await readJsonBody(request));
    const result = await createPayment(ctx, leaseId, input);
    return jsonOk(result, result.created ? 201 : 200);
  });
}
