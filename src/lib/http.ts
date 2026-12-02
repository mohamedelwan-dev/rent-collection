import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { BillingError } from "@/lib/billing";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const apiErrors = {
  unauthorized: (message = "Authentication required") =>
    new ApiError(401, "unauthorized", message),
  forbidden: (message = "You do not have permission to perform this action") =>
    new ApiError(403, "forbidden", message),
  notFound: (message = "Resource not found") =>
    new ApiError(404, "not_found", message),
  conflict: (message = "The request conflicts with the current state", details?: unknown) =>
    new ApiError(409, "conflict", message, details),
  unprocessable: (message = "The request violates a business rule", code = "unprocessable", details?: unknown) =>
    new ApiError(422, code, message, details),
  badRequest: (message = "Invalid request", details?: unknown) =>
    new ApiError(400, "bad_request", message, details),
  unsupportedMediaType: () =>
    new ApiError(415, "unsupported_media_type", "Content-Type must be application/json"),
  payloadTooLarge: () =>
    new ApiError(413, "payload_too_large", "Request body is too large"),
};

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ data }, { status });
}

function zodDetails(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

function prismaCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function prismaMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return "";
}

export function toErrorResponse(error: unknown): NextResponse {
  if (error instanceof ApiError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
      { status: error.status },
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "validation_error",
          message: "Request validation failed",
          details: zodDetails(error),
        },
      },
      { status: 400 },
    );
  }

  if (error instanceof BillingError) {
    return NextResponse.json(
      { error: { code: "billing_error", message: error.message } },
      { status: 400 },
    );
  }

  const code = prismaCode(error);
  if (code === "P2002") {
    return NextResponse.json(
      { error: { code: "conflict", message: "A record with the same unique values already exists" } },
      { status: 409 },
    );
  }
  if (code === "P2003") {
    return NextResponse.json(
      { error: { code: "constraint_violation", message: "The operation violates a database constraint" } },
      { status: 409 },
    );
  }
  if (code === "P2025") {
    return NextResponse.json(
      { error: { code: "not_found", message: "Resource not found" } },
      { status: 404 },
    );
  }

  const message = prismaMessage(error);
  if (
    message.includes("invoice_over_allocated") ||
    message.includes("payment_over_allocated") ||
    message.includes("allocation_") ||
    message.includes("payment_invalid_transition") ||
    message.includes("payment_terminal_state") ||
    message.includes("payment_immutable_fields") ||
    message.includes("gateway_bill_invalid_transition") ||
    message.includes("gateway_bill_terminal_state") ||
    message.includes("gateway_bill_immutable_fields") ||
    message.includes("audit_log_is_append_only")
  ) {
    return NextResponse.json(
      { error: { code: "conflict", message: "The operation conflicts with the current financial state" } },
      { status: 409 },
    );
  }

  console.error("Unhandled API error", error);
  return NextResponse.json(
    { error: { code: "internal_error", message: "An unexpected error occurred" } },
    { status: 500 },
  );
}

export async function runApi(handler: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await handler();
  } catch (error) {
    unstable_rethrow(error);
    return toErrorResponse(error);
  }
}

const MAX_BODY_BYTES = 64 * 1024;

export async function readJsonBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw apiErrors.unsupportedMediaType();
  }

  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
    throw apiErrors.payloadTooLarge();
  }
  if (text.trim() === "") {
    throw apiErrors.badRequest("Request body is required");
  }

  try {
    return JSON.parse(text);
  } catch {
    throw apiErrors.badRequest("Request body must be valid JSON");
  }
}

export async function readOptionalJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === "") {
    return {};
  }
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
    throw apiErrors.payloadTooLarge();
  }
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw apiErrors.unsupportedMediaType();
  }
  try {
    return JSON.parse(text);
  } catch {
    throw apiErrors.badRequest("Request body must be valid JSON");
  }
}
