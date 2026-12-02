import type { Prisma } from "@/generated/prisma/client";
import { generateSchedule, invoiceStatus, malaysiaToday } from "@/lib/billing";
import { writeAudit } from "@/lib/audit";
import {
  isUuid,
  requireLeaseAccess,
  requireOrgManager,
  type AuthContext,
} from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { apiErrors } from "@/lib/http";
import { dateOnly, isoDateTime, toUtcDate } from "@/lib/serialize";
import { withTransaction } from "@/lib/tx";
import type { CreateLeaseInput } from "@/lib/validation";

export interface CreateLeaseResult {
  leaseId: string;
  invoiceCount: number;
}

export async function createLease(
  ctx: AuthContext,
  input: CreateLeaseInput,
): Promise<CreateLeaseResult> {
  const unit = await getPrisma().unit.findUnique({ where: { id: input.unitId } });
  if (!unit) {
    throw apiErrors.notFound("Unit not found");
  }

  requireOrgManager(ctx, unit.orgId);

  const tenant = await getPrisma().tenant.findUnique({ where: { id: input.tenantId } });
  if (!tenant || tenant.orgId !== unit.orgId) {
    throw apiErrors.notFound("Tenant not found");
  }

  const monthlyRentSen = input.monthlyRentSen ?? unit.monthlyRentSen;
  const schedule = generateSchedule({
    startDate: input.startDate,
    endDate: input.endDate,
    monthlyRentSen,
    depositSen: input.depositSen,
  });

  const lease = await withTransaction(async (tx) => {
    const activeLease = await tx.lease.findFirst({
      where: { unitId: unit.id, status: "active" },
      select: { id: true },
    });
    if (activeLease) {
      throw apiErrors.conflict("Unit already has an active lease", {
        leaseId: activeLease.id,
      });
    }

    const created = await tx.lease.create({
      data: {
        orgId: unit.orgId,
        unitId: unit.id,
        tenantId: tenant.id,
        startDate: toUtcDate(input.startDate),
        endDate: toUtcDate(input.endDate),
        monthlyRentSen,
        depositSen: input.depositSen,
        status: "active",
        createdBy: ctx.id,
      },
    });

    await tx.invoice.createMany({
      data: schedule.map((entry) => ({
        orgId: unit.orgId,
        leaseId: created.id,
        kind: entry.kind,
        periodIndex: entry.periodIndex,
        periodStart: toUtcDate(entry.periodStart),
        periodEnd: toUtcDate(entry.periodEnd),
        dueDate: toUtcDate(entry.dueDate),
        amountSen: entry.amountSen,
      })),
    });

    await writeAudit(tx, {
      orgId: unit.orgId,
      actorUserId: ctx.id,
      action: "lease.created",
      entityType: "lease",
      entityId: created.id,
      metadata: {
        unitId: unit.id,
        tenantId: tenant.id,
        invoiceCount: schedule.length,
      },
    });

    return created;
  });

  return { leaseId: lease.id, invoiceCount: schedule.length };
}

export async function getLeaseDetail(ctx: AuthContext, leaseId: string) {
  const access = await requireLeaseAccess(ctx, leaseId);
  const lease = await getPrisma().lease.findUniqueOrThrow({
    where: { id: access.lease.id },
    include: {
      unit: true,
      tenant: true,
      invoices: { orderBy: [{ dueDate: "asc" }, { periodIndex: "asc" }] },
      payments: {
        orderBy: { createdAt: "desc" },
        include: { allocations: { orderBy: { createdAt: "asc" } } },
      },
    },
  });

  const asOf = malaysiaToday();

  return {
    lease: {
      id: lease.id,
      orgId: lease.orgId,
      status: lease.status,
      startDate: dateOnly(lease.startDate),
      endDate: dateOnly(lease.endDate),
      monthlyRentSen: lease.monthlyRentSen,
      depositSen: lease.depositSen,
      unit: {
        id: lease.unit.id,
        label: lease.unit.label,
        address: lease.unit.address,
      },
      tenant: {
        id: lease.tenant.id,
        fullName: lease.tenant.fullName,
        email: lease.tenant.email,
        phone: lease.tenant.phone,
      },
      createdAt: isoDateTime(lease.createdAt),
    },
    invoices: lease.invoices.map((invoice) => ({
      id: invoice.id,
      kind: invoice.kind,
      periodIndex: invoice.periodIndex,
      periodStart: dateOnly(invoice.periodStart),
      periodEnd: dateOnly(invoice.periodEnd),
      dueDate: dateOnly(invoice.dueDate),
      amountSen: invoice.amountSen,
      paidSen: invoice.paidSen,
      outstandingSen: invoice.amountSen - invoice.paidSen,
      status: invoiceStatus({
        totalSen: invoice.amountSen,
        paidSen: invoice.paidSen,
        dueDate: dateOnly(invoice.dueDate),
        asOf,
        voided: invoice.voidedAt !== null,
      }),
      voidedAt: isoDateTime(invoice.voidedAt),
    })),
    payments: lease.payments.map((payment) => ({
      id: payment.id,
      amountSen: payment.amountSen,
      method: payment.method,
      status: payment.status,
      slipPath: payment.slipPath,
      reference: payment.reference,
      createdBy: payment.createdBy,
      approvedBy: payment.approvedBy,
      approvedAt: isoDateTime(payment.approvedAt),
      rejectedAt: isoDateTime(payment.rejectedAt),
      rejectionReason: payment.rejectionReason,
      voidedAt: isoDateTime(payment.voidedAt),
      voidReason: payment.voidReason,
      createdAt: isoDateTime(payment.createdAt),
      allocations: payment.allocations.map((allocation) => ({
        invoiceId: allocation.invoiceId,
        amountSen: allocation.amountSen,
      })),
    })),
  };
}

export interface LockedInvoiceRow {
  id: string;
  amount_sen: number;
  paid_sen: number;
  due_date: Date;
  kind: string;
  period_index: number;
}

export async function lockLeaseInvoices(
  tx: Prisma.TransactionClient,
  leaseId: string,
): Promise<LockedInvoiceRow[]> {
  return tx.$queryRaw<LockedInvoiceRow[]>`
    select id, amount_sen, paid_sen, due_date, kind, period_index
    from public.invoices
    where lease_id = ${leaseId}::uuid
    order by due_date asc,
      case kind when 'deposit' then 0 else 1 end asc,
      period_index asc,
      id asc
    for update
  `;
}

export function totalOutstanding(rows: LockedInvoiceRow[]): number {
  return rows.reduce(
    (sum, row) => sum + Math.max(row.amount_sen - row.paid_sen, 0),
    0,
  );
}

export interface LeaseListSummary {
  id: string;
  organizationId: string;
  organizationName: string;
  status: string;
  startDate: string;
  endDate: string;
  monthlyRentSen: number;
  depositSen: number;
  unit: {
    id: string;
    label: string;
    address: string | null;
    monthlyRentSen: number;
  };
  tenant: {
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
  };
  totals: {
    billedSen: number;
    paidSen: number;
    outstandingSen: number;
    overdueCount: number;
    invoiceCount: number;
    pendingPaymentCount: number;
  };
  nextDueDate: string | null;
  nextDueSen: number;
  createdAt: string;
}

export async function listLeases(
  ctx: AuthContext,
  requestedOrgId?: string,
): Promise<LeaseListSummary[]> {
  const staffOrgIds = ctx.memberships
    .filter((membership) => membership.role !== "tenant")
    .map((membership) => membership.orgId);
  const tenantOrgIds = ctx.memberships
    .filter((membership) => membership.role === "tenant")
    .map((membership) => membership.orgId);

  let where: Prisma.LeaseWhereInput;

  if (requestedOrgId !== undefined) {
    if (!isUuid(requestedOrgId)) {
      throw apiErrors.badRequest("organizationId must be a UUID");
    }
    const membership = ctx.memberships.find(
      (entry) => entry.orgId === requestedOrgId,
    );
    if (!membership) {
      throw apiErrors.notFound("Organization not found");
    }
    where =
      membership.role === "tenant"
        ? { orgId: requestedOrgId, tenant: { userId: ctx.id } }
        : { orgId: requestedOrgId };
  } else if (staffOrgIds.length === 0 && tenantOrgIds.length === 0) {
    return [];
  } else {
    where = {
      OR: [
        ...(staffOrgIds.length > 0 ? [{ orgId: { in: staffOrgIds } }] : []),
        ...(tenantOrgIds.length > 0
          ? [{ orgId: { in: tenantOrgIds }, tenant: { userId: ctx.id } }]
          : []),
      ],
    };
  }

  const asOf = malaysiaToday();
  const leases = await getPrisma().lease.findMany({
    where,
    include: {
      organization: { select: { name: true } },
      unit: true,
      tenant: true,
      invoices: {
        select: {
          amountSen: true,
          paidSen: true,
          dueDate: true,
          voidedAt: true,
        },
        orderBy: { dueDate: "asc" },
      },
      payments: {
        where: { status: "pending" },
        select: { id: true },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });

  return leases.map((lease) => {
    let billedSen = 0;
    let paidSen = 0;
    let outstandingSen = 0;
    let overdueCount = 0;
    let nextDueDate: string | null = null;
    let nextDueSen = 0;

    for (const invoice of lease.invoices) {
      const outstanding = invoice.amountSen - invoice.paidSen;
      const status = invoiceStatus({
        totalSen: invoice.amountSen,
        paidSen: invoice.paidSen,
        dueDate: dateOnly(invoice.dueDate),
        asOf,
        voided: invoice.voidedAt !== null,
      });

      if (status === "void") {
        continue;
      }

      billedSen += invoice.amountSen;
      paidSen += invoice.paidSen;
      if (outstanding > 0) {
        outstandingSen += outstanding;
        if (status === "overdue") {
          overdueCount += 1;
        }
        if (nextDueDate === null) {
          nextDueDate = dateOnly(invoice.dueDate);
          nextDueSen = outstanding;
        }
      }
    }

    return {
      id: lease.id,
      organizationId: lease.orgId,
      organizationName: lease.organization.name,
      status: lease.status,
      startDate: dateOnly(lease.startDate),
      endDate: dateOnly(lease.endDate),
      monthlyRentSen: lease.monthlyRentSen,
      depositSen: lease.depositSen,
      unit: {
        id: lease.unit.id,
        label: lease.unit.label,
        address: lease.unit.address,
        monthlyRentSen: lease.unit.monthlyRentSen,
      },
      tenant: {
        id: lease.tenant.id,
        fullName: lease.tenant.fullName,
        email: lease.tenant.email,
        phone: lease.tenant.phone,
      },
      totals: {
        billedSen,
        paidSen,
        outstandingSen,
        overdueCount,
        invoiceCount: lease.invoices.filter(
          (invoice) => invoice.voidedAt === null,
        ).length,
        pendingPaymentCount: lease.payments.length,
      },
      nextDueDate,
      nextDueSen,
      createdAt: lease.createdAt.toISOString(),
    };
  });
}

export interface LeaseOptions {
  organization: {
    id: string;
    name: string;
    slug: string;
  };
  units: Array<{
    id: string;
    label: string;
    address: string | null;
    monthlyRentSen: number;
  }>;
  tenants: Array<{
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
  }>;
}

export async function getLeaseOptions(
  ctx: AuthContext,
  orgId: string,
): Promise<LeaseOptions> {
  requireOrgManager(ctx, orgId);

  const organization = await getPrisma().organization.findUnique({
    where: { id: orgId },
    select: { id: true, name: true, slug: true },
  });
  if (!organization) {
    throw apiErrors.notFound("Organization not found");
  }

  const [units, tenants] = await Promise.all([
    getPrisma().unit.findMany({
      where: { orgId, leases: { none: { status: "active" } } },
      select: {
        id: true,
        label: true,
        address: true,
        monthlyRentSen: true,
      },
      orderBy: { label: "asc" },
    }),
    getPrisma().tenant.findMany({
      where: { orgId },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
      },
      orderBy: [{ fullName: "asc" }, { email: "asc" }],
    }),
  ]);

  return { organization, units, tenants };
}
