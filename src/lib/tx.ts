import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";

function isRetryableConcurrencyError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  if (code === "P2034") {
    return true;
  }
  const message = error instanceof Error ? error.message : "";
  return message.includes("40001") || message.includes("40P01") || message.includes("deadlock");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withTransaction<T>(
  handler: (tx: Prisma.TransactionClient) => Promise<T>,
  attempts = 3,
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await getPrisma().$transaction(handler, {
        isolationLevel: "ReadCommitted",
        maxWait: 5_000,
        timeout: 15_000,
      });
    } catch (error) {
      lastError = error;
      if (!isRetryableConcurrencyError(error) || attempt === attempts) {
        throw error;
      }
      await sleep(25 * attempt);
    }
  }

  throw lastError;
}
