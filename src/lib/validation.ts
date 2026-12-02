import { z } from "zod";
import { isIsoDate } from "@/lib/billing";

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD")
  .refine(isIsoDate, "must be a real calendar date");

export const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "must be YYYY-MM");

export const uuidSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    "must be a UUID",
  );

const senSchema = z
  .number()
  .int("must be an integer number of sen")
  .min(1, "must be greater than zero")
  .max(1_000_000_000_000, "is too large");

export const createLeaseSchema = z
  .object({
    unitId: uuidSchema,
    tenantId: uuidSchema,
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    monthlyRentSen: senSchema.optional(),
    depositSen: z.number().int().min(0).max(1_000_000_000_000),
  })
  .strict();

export const createPaymentSchema = z
  .object({
    amountSen: senSchema,
    method: z.enum(["cash", "bank_transfer"]),
    slipPath: z.string().trim().min(1).max(500).optional(),
    reference: z.string().trim().max(120).optional(),
    idempotencyKey: z.string().trim().min(8).max(100).optional(),
  })
  .strict();

export const rejectPaymentSchema = z
  .object({
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const voidPaymentSchema = z
  .object({
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const createGatewayBillSchema = z
  .object({
    invoiceId: uuidSchema,
  })
  .strict();

const isoDateTimeSchema = z
  .string()
  .trim()
  .refine(
    (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
      !Number.isNaN(Date.parse(value)),
    "must be an ISO-8601 date-time",
  );

export const gatewayWebhookSchema = z
  .object({
    eventId: z.string().trim().min(1).max(200),
    billRef: z.string().trim().min(24).max(200),
    amountSen: senSchema,
    status: z.literal("paid"),
    paidAt: isoDateTimeSchema,
  })
  .strict();

export type CreateLeaseInput = z.infer<typeof createLeaseSchema>;
export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type CreateGatewayBillInput = z.infer<typeof createGatewayBillSchema>;
export type GatewayWebhookPayload = z.infer<typeof gatewayWebhookSchema>;
