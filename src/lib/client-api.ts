import type { ApiErrorBody } from "@/lib/api-types";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = body.code;
    this.details = body.details;
  }
}

interface ApiEnvelope<T> {
  data?: T;
  error?: ApiErrorBody;
}

export async function apiRequest<T>(
  path: string,
  options: {
    token: string;
    method?: "GET" | "POST";
    body?: unknown;
    signal?: AbortSignal;
  },
): Promise<T> {
  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers: {
      authorization: `Bearer ${options.token}`,
      ...(options.body === undefined
        ? {}
        : { "content-type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: "no-store",
    signal: options.signal,
  });

  let payload: ApiEnvelope<T> | null = null;
  try {
    payload = (await response.json()) as ApiEnvelope<T>;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new ApiRequestError(
      response.status,
      payload?.error ?? {
        code: "request_failed",
        message: `Request failed with status ${response.status}`,
      },
    );
  }

  if (!payload || payload.data === undefined) {
    throw new ApiRequestError(response.status, {
      code: "invalid_response",
      message: "The server returned an unexpected response",
    });
  }

  return payload.data;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (Array.isArray(error.details) && error.details.length > 0) {
      const first = error.details[0] as { path?: unknown; message?: unknown };
      if (typeof first.message === "string") {
        return first.message;
      }
    }
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Something went wrong. Please try again.";
}

export type AuthorizedRequest = <T>(
  path: string,
  options?: {
    method?: "GET" | "POST";
    body?: unknown;
  },
) => Promise<T>;
