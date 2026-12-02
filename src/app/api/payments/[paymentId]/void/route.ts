import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { jsonOk, readOptionalJsonBody, runApi } from "@/lib/http";
import { voidPayment } from "@/lib/payment-service";
import { voidPaymentSchema } from "@/lib/validation";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ paymentId: string }> },
) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const { paymentId } = await context.params;
    const input = voidPaymentSchema.parse(await readOptionalJsonBody(request));
    return jsonOk(await voidPayment(ctx, paymentId, input.reason));
  });
}
