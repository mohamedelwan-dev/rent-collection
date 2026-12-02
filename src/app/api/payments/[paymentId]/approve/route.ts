import type { NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { jsonOk, runApi } from "@/lib/http";
import { approvePayment } from "@/lib/payment-service";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ paymentId: string }> },
) {
  return runApi(async () => {
    const ctx = await getAuthContext(request);
    const { paymentId } = await context.params;
    return jsonOk(await approvePayment(ctx, paymentId));
  });
}
