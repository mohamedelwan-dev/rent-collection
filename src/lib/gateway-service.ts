import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { malaysiaToday } from "@/lib/billing";
import { writeAudit } from "@/lib/audit";
import { requireLeaseAccess, type AuthContext } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { getGatewayBillTtlMinutes, getGatewayWebhookSecret } from "@/lib/env";
import { apiErrors, ApiError } from "@/lib/http";
import { dateOnly } from "@/lib/serialize";
import { withTransaction } from "@/lib/tx";
import { gatewayWebhookSchema } from "@/lib/validation";

export function signGatewayPayload(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyGatewaySignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): boolean {
  if (!signatureHeader) {
    return false;
  }
  const supplied = signatureHeader.startsWith("sha256=")
    ? signatureHeader.slice("sha256=".length)
    : signatureHeader;

  if (!/^[0-9a-f]{64}$/i.test(supplied)) {
    return false;
  }

  const expected = Buffer.from(signGatewayPayload(rawBody, secret), "hex");
  const provided = Buffer.from(supplied, "hex");
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}

export interface GatewayBillResult {
  billId: string;
  billRef: string;
  invoiceId: string;
  amountSen: number;
  status: string;
  expiresAt: string | null;
  created: boolean;
}

export async function createGatewayBill(
  ctx: AuthContext,
  leaseId: string,
  invoiceId: string,
): Promise<GatewayBillResult> {
  const access = await requireLeaseAccess(ctx, leaseId);
  if (access.role === "tenant") {
    throw apiErrors.forbidden("Staff or manager role required");
  }
  const { lease } = access;

  const invoice = await getPrisma().invoice.findUnique({ where: { id: invoiceId } });
  if (
    !invoice ||
    invoice.leaseId !== lease.id ||
    invoice.orgId !== lease.orgId
  ) {
    throw apiErrors.notFound("Invoice not found");
  }
  if (invoice.voidedAt) {
    throw apiErrors.unprocessable("Void invoices cannot be billed", "invoice_void");
  }

  const outstanding = invoice.amountSen - invoice.paidSen;
  if (outstanding <= 0) {
    throw apiErrors.unprocessable("Invoice is already fully paid", "invoice_paid");
  }
  if (dateOnly(invoice.dueDate) > malaysiaToday()) {
    throw apiErrors.unprocessable("Invoice is not yet due", "invoice_not_due");
  }

  const existing = await getPrisma().gatewayBill.findFirst({
    where: { invoiceId: invoice.id, status: "pending" },
  });
  if (existing) {
    return {
      billId: existing.id,
      billRef: existing.billRef,
      invoiceId: existing.invoiceId,
      amountSen: existing.amountSen,
      status: existing.status,
      expiresAt: existing.expiresAt?.toISOString() ?? null,
      created: false,
    };
  }

  const expiresAt = new Date(
    Date.now() + getGatewayBillTtlMinutes() * 60_000,
  );
  const billRef = `bill_${randomBytes(32).toString("base64url")}`;

  try {
    const bill = await withTransaction(async (tx) => {
      const created = await tx.gatewayBill.create({
        data: {
          orgId: lease.orgId,
          invoiceId: invoice.id,
          billRef,
          amountSen: outstanding,
          provider: "simulated",
          status: "pending",
          expiresAt,
        },
      });

      await writeAudit(tx, {
        orgId: lease.orgId,
        actorUserId: ctx.id,
        action: "gateway_bill.created",
        entityType: "gateway_bill",
        entityId: created.id,
        metadata: {
          invoiceId: invoice.id,
          amountSen: outstanding,
          expiresAt: expiresAt.toISOString(),
        },
      });

      return created;
    });

    return {
      billId: bill.id,
      billRef: bill.billRef,
      invoiceId: bill.invoiceId,
      amountSen: bill.amountSen,
      status: bill.status,
      expiresAt: bill.expiresAt?.toISOString() ?? null,
      created: true,
    };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      (error as { code?: unknown }).code === "P2002"
    ) {
      const raced = await getPrisma().gatewayBill.findFirst({
        where: { invoiceId: invoice.id, status: "pending" },
      });
      if (raced) {
        return {
          billId: raced.id,
          billRef: raced.billRef,
          invoiceId: raced.invoiceId,
          amountSen: raced.amountSen,
          status: raced.status,
          expiresAt: raced.expiresAt?.toISOString() ?? null,
          created: false,
        };
      }
    }
    throw error;
  }
}

export interface WebhookResult {
  billId: string;
  paymentId: string | null;
  duplicate: boolean;
}

const MAX_WEBHOOK_BYTES = 64 * 1024;

export async function processGatewayWebhook(
  rawBody: string,
  signatureHeader: string | null,
): Promise<WebhookResult> {
  const secret = getGatewayWebhookSecret();

  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
    throw apiErrors.payloadTooLarge();
  }
  if (!verifyGatewaySignature(rawBody, signatureHeader, secret)) {
    throw new ApiError(401, "invalid_signature", "Invalid webhook signature");
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw apiErrors.badRequest("Webhook body must be valid JSON");
  }

  const payload = gatewayWebhookSchema.parse(json);

  return withTransaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      select id from public.gateway_bills
      where bill_ref = ${payload.billRef}
      for update
    `;
    if (locked.length === 0) {
      throw apiErrors.notFound("Gateway bill not found");
    }

    const bill = await tx.gatewayBill.findUniqueOrThrow({
      where: { id: locked[0].id },
    });

    if (bill.amountSen !== payload.amountSen) {
      throw apiErrors.badRequest("Webhook amount does not match the gateway bill");
    }

    if (bill.status === "paid") {
      return {
        billId: bill.id,
        paymentId: bill.paymentId,
        duplicate: true,
      };
    }

    if (bill.status !== "pending") {
      throw apiErrors.conflict("Gateway bill is not payable", {
        status: bill.status,
      });
    }

    if (bill.expiresAt && bill.expiresAt.getTime() <= Date.now()) {
      throw apiErrors.conflict("Gateway bill has expired");
    }

    const usedEvent = await tx.gatewayBill.findFirst({
      where: { providerEventId: payload.eventId },
      select: { id: true, status: true },
    });
    if (usedEvent) {
      throw apiErrors.conflict("Webhook event has already been processed");
    }

    const invoiceRows = await tx.$queryRaw<
      Array<{
        id: string;
        lease_id: string;
        amount_sen: number;
        paid_sen: number;
        voided_at: Date | null;
      }>
    >`
      select id, lease_id, amount_sen, paid_sen, voided_at
      from public.invoices
      where id = ${bill.invoiceId}::uuid
      for update
    `;
    const invoice = invoiceRows[0];
    if (!invoice) {
      throw apiErrors.notFound("Invoice not found");
    }
    if (invoice.voided_at) {
      throw apiErrors.conflict("Invoice is void");
    }

    const outstanding = invoice.amount_sen - invoice.paid_sen;
    if (outstanding < bill.amountSen) {
      throw apiErrors.conflict(
        "Invoice no longer has enough outstanding balance for this bill",
      );
    }

    const now = new Date();
    const payment = await tx.payment.create({
      data: {
        orgId: bill.orgId,
        leaseId: invoice.lease_id,
        amountSen: bill.amountSen,
        method: "gateway",
        status: "approved",
        reference: `gateway:${bill.billRef}`,
        approvedAt: now,
      },
    });

    await tx.paymentAllocation.create({
      data: {
        orgId: bill.orgId,
        paymentId: payment.id,
        invoiceId: bill.invoiceId,
        amountSen: bill.amountSen,
      },
    });

    const updated = await tx.gatewayBill.update({
      where: { id: bill.id },
      data: {
        status: "paid",
        paymentId: payment.id,
        providerEventId: payload.eventId,
        paidAt: now,
      },
    });

    await writeAudit(tx, {
      orgId: bill.orgId,
      actorUserId: null,
      actorType: "gateway",
      action: "gateway.webhook.paid",
      entityType: "gateway_bill",
      entityId: bill.id,
      metadata: {
        eventId: payload.eventId,
        billRef: bill.billRef,
        amountSen: bill.amountSen,
        paymentId: payment.id,
        invoiceId: bill.invoiceId,
        providerPaidAt: payload.paidAt,
      },
    });

    return {
      billId: updated.id,
      paymentId: payment.id,
      duplicate: false,
    };
  });
}
