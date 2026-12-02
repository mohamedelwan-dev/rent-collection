import type { Prisma, Payment } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import {
  requireLeaseAccess,
  requireManagerForPayment,
  requirePaymentAccess,
  type AuthContext,
} from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { apiErrors } from "@/lib/http";
import {
  lockLeaseInvoices,
  totalOutstanding,
  type LockedInvoiceRow,
} from "@/lib/lease-service";
import { withTransaction } from "@/lib/tx";
import type { CreatePaymentInput } from "@/lib/validation";

export interface PaymentMutationResult {
  paymentId: string;
  created?: boolean;
  status: string;
  amountSen: number;
  allocations: Array<{ invoiceId: string; amountSen: number }>;
}

function validateSlipPath(orgId: string, leaseId: string, slipPath: string): void {
  if (slipPath.includes("..")) {
    throw apiErrors.badRequest("slipPath is not a valid storage path");
  }
  if (!slipPath.startsWith(`${orgId}/${leaseId}/`)) {
    throw apiErrors.badRequest(
      "slipPath must be scoped to the organization and lease",
    );
  }
}

async function lockPayment(
  tx: Prisma.TransactionClient,
  paymentId: string,
): Promise<Payment> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    select id from public.payments where id = ${paymentId}::uuid for update
  `;
  if (rows.length === 0) {
    throw apiErrors.notFound("Payment not found");
  }
  return tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
}

async function applyAllocations(
  tx: Prisma.TransactionClient,
  payment: Payment,
  lockedInvoices: LockedInvoiceRow[],
): Promise<Array<{ invoiceId: string; amountSen: number }>> {
  const alreadyAllocated = await tx.paymentAllocation.aggregate({
    where: { paymentId: payment.id },
    _sum: { amountSen: true },
  });

  let remaining = payment.amountSen - (alreadyAllocated._sum.amountSen ?? 0);
  if (remaining < 0) {
    throw apiErrors.conflict("Payment has been over-allocated");
  }

  const allocations: Array<{ invoiceId: string; amountSen: number }> = [];

  for (const invoice of lockedInvoices) {
    if (remaining === 0) {
      break;
    }
    const outstanding = invoice.amount_sen - invoice.paid_sen;
    if (outstanding <= 0) {
      continue;
    }
    const amount = Math.min(remaining, outstanding);
    await tx.paymentAllocation.create({
      data: {
        orgId: payment.orgId,
        paymentId: payment.id,
        invoiceId: invoice.id,
        amountSen: amount,
      },
    });
    allocations.push({ invoiceId: invoice.id, amountSen: amount });
    remaining -= amount;
  }

  if (remaining > 0) {
    throw apiErrors.unprocessable(
      "Payment exceeds the lease outstanding balance",
      "insufficient_outstanding",
      { unallocatedSen: remaining },
    );
  }

  return allocations;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    (error as { code?: unknown }).code === "P2002"
  );
}

export async function createPayment(
  ctx: AuthContext,
  leaseId: string,
  input: CreatePaymentInput,
): Promise<PaymentMutationResult> {
  const access = await requireLeaseAccess(ctx, leaseId);
  const { lease } = access;

  if (access.role === "tenant") {
    if (input.method !== "bank_transfer") {
      throw apiErrors.forbidden("Tenants may only submit bank transfers");
    }
    if (!input.slipPath) {
      throw apiErrors.badRequest("slipPath is required for tenant payment submissions");
    }
  }

  if (input.slipPath) {
    validateSlipPath(lease.orgId, lease.id, input.slipPath);
  }

  const isManager = access.role === "manager";
  const now = new Date();

  if (input.idempotencyKey) {
    const existing = await getPrisma().payment.findFirst({
      where: { orgId: lease.orgId, idempotencyKey: input.idempotencyKey },
    });
    if (existing) {
      if (existing.leaseId !== lease.id || existing.createdBy !== ctx.id) {
        throw apiErrors.conflict("Idempotency key has already been used");
      }
      return {
        paymentId: existing.id,
        created: false,
        status: existing.status,
        amountSen: existing.amountSen,
        allocations: [],
      };
    }
  }

  try {
    const result = await withTransaction(async (tx) => {
      const lockedInvoices = await lockLeaseInvoices(tx, lease.id);
      const outstanding = totalOutstanding(lockedInvoices);
      if (input.amountSen > outstanding) {
        throw apiErrors.unprocessable(
          "Payment amount exceeds the lease outstanding balance",
          "amount_exceeds_outstanding",
          { outstandingSen: outstanding },
        );
      }

      const payment = await tx.payment.create({
        data: {
          orgId: lease.orgId,
          leaseId: lease.id,
          amountSen: input.amountSen,
          method: input.method,
          status: isManager ? "approved" : "pending",
          slipPath: input.slipPath ?? null,
          reference: input.reference ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          createdBy: ctx.id,
          approvedBy: isManager ? ctx.id : null,
          approvedAt: isManager ? now : null,
        },
      });

      await writeAudit(tx, {
        orgId: lease.orgId,
        actorUserId: ctx.id,
        action: "payment.created",
        entityType: "payment",
        entityId: payment.id,
        metadata: {
          leaseId: lease.id,
          amountSen: payment.amountSen,
          method: payment.method,
          status: payment.status,
        },
      });

      let allocations: Array<{ invoiceId: string; amountSen: number }> = [];
      if (isManager) {
        allocations = await applyAllocations(tx, payment, lockedInvoices);
        await writeAudit(tx, {
          orgId: lease.orgId,
          actorUserId: ctx.id,
          action: "payment.approved",
          entityType: "payment",
          entityId: payment.id,
          metadata: { allocations },
        });
      }

      return { payment, allocations };
    });

    return {
      paymentId: result.payment.id,
      created: true,
      status: result.payment.status,
      amountSen: result.payment.amountSen,
      allocations: result.allocations,
    };
  } catch (error) {
    if (input.idempotencyKey && isUniqueViolation(error)) {
      const existing = await getPrisma().payment.findFirst({
        where: { orgId: lease.orgId, idempotencyKey: input.idempotencyKey },
      });
      if (existing && existing.leaseId === lease.id && existing.createdBy === ctx.id) {
        return {
          paymentId: existing.id,
          created: false,
          status: existing.status,
          amountSen: existing.amountSen,
          allocations: [],
        };
      }
    }
    throw error;
  }
}

export async function approvePayment(
  ctx: AuthContext,
  paymentId: string,
): Promise<PaymentMutationResult> {
  const access = await requirePaymentAccess(ctx, paymentId);
  requireManagerForPayment(access);

  const result = await withTransaction(async (tx) => {
    const payment = await lockPayment(tx, paymentId);
    if (payment.status !== "pending") {
      throw apiErrors.conflict("Only pending payments can be approved");
    }

    const lockedInvoices = await lockLeaseInvoices(tx, payment.leaseId);
    const approved = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "approved",
        approvedBy: ctx.id,
        approvedAt: new Date(),
      },
    });

    const allocations = await applyAllocations(tx, approved, lockedInvoices);
    await writeAudit(tx, {
      orgId: payment.orgId,
      actorUserId: ctx.id,
      action: "payment.approved",
      entityType: "payment",
      entityId: payment.id,
      metadata: { allocations },
    });

    return { payment: approved, allocations };
  });

  return {
    paymentId: result.payment.id,
    status: result.payment.status,
    amountSen: result.payment.amountSen,
    allocations: result.allocations,
  };
}

export async function rejectPayment(
  ctx: AuthContext,
  paymentId: string,
  reason?: string,
): Promise<PaymentMutationResult> {
  const access = await requirePaymentAccess(ctx, paymentId);
  requireManagerForPayment(access);

  const result = await withTransaction(async (tx) => {
    const payment = await lockPayment(tx, paymentId);
    if (payment.status !== "pending") {
      throw apiErrors.conflict("Only pending payments can be rejected");
    }

    const rejected = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "rejected",
        rejectedBy: ctx.id,
        rejectedAt: new Date(),
        rejectionReason: reason ?? null,
      },
    });

    await writeAudit(tx, {
      orgId: payment.orgId,
      actorUserId: ctx.id,
      action: "payment.rejected",
      entityType: "payment",
      entityId: payment.id,
      metadata: { reason: reason ?? null },
    });

    return rejected;
  });

  return {
    paymentId: result.id,
    status: result.status,
    amountSen: result.amountSen,
    allocations: [],
  };
}

export async function voidPayment(
  ctx: AuthContext,
  paymentId: string,
  reason?: string,
): Promise<PaymentMutationResult> {
  const access = await requirePaymentAccess(ctx, paymentId);
  requireManagerForPayment(access);

  const result = await withTransaction(async (tx) => {
    const payment = await lockPayment(tx, paymentId);
    if (payment.status === "rejected") {
      throw apiErrors.conflict("Rejected payments cannot be voided");
    }
    if (payment.status === "void") {
      throw apiErrors.conflict("Payment is already void");
    }

    const allocationSummary = await tx.paymentAllocation.aggregate({
      where: { paymentId: payment.id },
      _sum: { amountSen: true },
      _count: { _all: true },
    });

    await tx.paymentAllocation.deleteMany({ where: { paymentId: payment.id } });

    const voided = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "void",
        voidedBy: ctx.id,
        voidedAt: new Date(),
        voidReason: reason ?? null,
      },
    });

    await writeAudit(tx, {
      orgId: payment.orgId,
      actorUserId: ctx.id,
      action: "payment.voided",
      entityType: "payment",
      entityId: payment.id,
      metadata: {
        reason: reason ?? null,
        reversedAllocationCount: allocationSummary._count._all,
        reversedSen: allocationSummary._sum.amountSen ?? 0,
      },
    });

    return voided;
  });

  return {
    paymentId: result.id,
    status: result.status,
    amountSen: result.amountSen,
    allocations: [],
  };
}
