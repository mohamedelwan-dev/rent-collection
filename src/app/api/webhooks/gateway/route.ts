import type { NextRequest } from "next/server";
import { processGatewayWebhook } from "@/lib/gateway-service";
import { apiErrors, jsonOk, runApi } from "@/lib/http";

export async function POST(request: NextRequest) {
  return runApi(async () => {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      throw apiErrors.unsupportedMediaType();
    }

    const rawBody = await request.text();
    const signature =
      request.headers.get("x-gateway-signature") ??
      request.headers.get("x-signature");

    const result = await processGatewayWebhook(rawBody, signature);
    return jsonOk(result);
  });
}
