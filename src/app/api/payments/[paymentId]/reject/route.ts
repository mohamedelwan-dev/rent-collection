import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { jsonOk, readOptionalJsonBody, runApi } from "@/lib/http";
import { rejectPayment } from "@/lib/payment-service";
import { rejectPaymentSchema } from "@/lib/validation";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ paymentId: string }> },
) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const { paymentId } = await context.params;
    const input = rejectPaymentSchema.parse(await readOptionalJsonBody(request));
    return jsonOk(await rejectPayment(ctx, paymentId, input.reason));
  });
}
