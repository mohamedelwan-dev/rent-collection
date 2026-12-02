import "dotenv/config";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";
import { generateSchedule } from "../src/lib/billing";

const databaseUrl = process.env.DATABASE_URL;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!databaseUrl || !supabaseUrl || !serviceRoleKey) {
  throw new Error(
    "DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required",
  );
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

const admin: SupabaseClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const PASSWORDS = {
  manager: "Manager123!",
  staff: "Staff123!",
  tenant: "Tenant123!",
} as const;

interface SeedUser {
  id: string;
  email: string;
}

async function listAllUsers(): Promise<Array<{ id: string; email?: string }>> {
  const users: Array<{ id: string; email?: string }> = [];
  let page = 1;
  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) {
      throw new Error(`Failed to list auth users: ${error.message}`);
    }
    users.push(...data.users.map((user) => ({ id: user.id, email: user.email })));
    if (data.users.length < 200) {
      return users;
    }
    page += 1;
  }
}

async function ensureUser(
  email: string,
  password: string,
  fullName: string,
): Promise<SeedUser> {
  const existing = (await listAllUsers()).find(
    (user) => user.email?.toLowerCase() === email.toLowerCase(),
  );

  if (existing) {
    const { error } = await admin.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    if (error) {
      throw new Error(`Failed to update auth user ${email}: ${error.message}`);
    }
    return { id: existing.id, email };
  }

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) {
    throw new Error(`Failed to create auth user ${email}: ${error?.message ?? "unknown"}`);
  }
  return { id: data.user.id, email };
}

function toUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

async function writeAudit(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    action: string;
    entityType: string;
    entityId: string;
    metadata: Prisma.InputJsonValue;
  },
): Promise<void> {
  await tx.auditLog.create({
    data: {
      orgId: input.orgId,
      actorUserId: null,
      actorType: "system",
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata,
    },
  });
}

async function ensureLease(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    unitId: string;
    tenantId: string;
    startDate: string;
    endDate: string;
    monthlyRentSen: number;
    depositSen: number;
    createdBy: string;
  },
) {
  const startDate = toUtcDate(input.startDate);
  const existing = await tx.lease.findFirst({
    where: {
      unitId: input.unitId,
      tenantId: input.tenantId,
      startDate,
    },
  });
  if (existing) {
    return existing;
  }

  const schedule = generateSchedule({
    startDate: input.startDate,
    endDate: input.endDate,
    monthlyRentSen: input.monthlyRentSen,
    depositSen: input.depositSen,
  });

  const lease = await tx.lease.create({
    data: {
      orgId: input.orgId,
      unitId: input.unitId,
      tenantId: input.tenantId,
      startDate,
      endDate: toUtcDate(input.endDate),
      monthlyRentSen: input.monthlyRentSen,
      depositSen: input.depositSen,
      status: "active",
      createdBy: input.createdBy,
    },
  });

  await tx.invoice.createMany({
    data: schedule.map((entry) => ({
      orgId: input.orgId,
      leaseId: lease.id,
      kind: entry.kind,
      periodIndex: entry.periodIndex,
      periodStart: toUtcDate(entry.periodStart),
      periodEnd: toUtcDate(entry.periodEnd),
      dueDate: toUtcDate(entry.dueDate),
      amountSen: entry.amountSen,
    })),
  });

  await writeAudit(tx, {
    orgId: input.orgId,
    action: "seed.lease.created",
    entityType: "lease",
    entityId: lease.id,
    metadata: { invoiceCount: schedule.length },
  });

  return lease;
}

async function allocate(
  tx: Prisma.TransactionClient,
  payment: { id: string; orgId: string; leaseId: string; amountSen: number },
) {
  const invoices = await tx.invoice.findMany({
    where: { leaseId: payment.leaseId, voidedAt: null },
    orderBy: [{ dueDate: "asc" }, { kind: "asc" }, { periodIndex: "asc" }],
  });

  let remaining = payment.amountSen;
  const allocations: Array<{ invoiceId: string; amountSen: number }> = [];

  for (const invoice of invoices) {
    if (remaining === 0) {
      break;
    }
    const outstanding = invoice.amountSen - invoice.paidSen;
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
    throw new Error(`Seed payment ${payment.id} exceeded the outstanding balance`);
  }

  return allocations;
}

async function ensureApprovedPayment(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    leaseId: string;
    amountSen: number;
    method: "cash" | "bank_transfer";
    idempotencyKey: string;
    approvedBy: string;
    approvedAt: Date;
    reference?: string;
  },
) {
  const existing = await tx.payment.findFirst({
    where: { orgId: input.orgId, idempotencyKey: input.idempotencyKey },
  });
  if (existing) {
    return existing;
  }

  const payment = await tx.payment.create({
    data: {
      orgId: input.orgId,
      leaseId: input.leaseId,
      amountSen: input.amountSen,
      method: input.method,
      status: "approved",
      reference: input.reference ?? null,
      idempotencyKey: input.idempotencyKey,
      createdBy: input.approvedBy,
      approvedBy: input.approvedBy,
      approvedAt: input.approvedAt,
    },
  });

  const allocations = await allocate(tx, payment);

  await writeAudit(tx, {
    orgId: input.orgId,
    action: "seed.payment.approved",
    entityType: "payment",
    entityId: payment.id,
    metadata: { amountSen: payment.amountSen, allocations },
  });

  return payment;
}

async function ensurePendingPayment(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string;
    leaseId: string;
    amountSen: number;
    method: "cash" | "bank_transfer";
    idempotencyKey: string;
    createdBy: string;
    slipPath?: string;
  },
) {
  const existing = await tx.payment.findFirst({
    where: { orgId: input.orgId, idempotencyKey: input.idempotencyKey },
  });
  if (existing) {
    return existing;
  }

  const payment = await tx.payment.create({
    data: {
      orgId: input.orgId,
      leaseId: input.leaseId,
      amountSen: input.amountSen,
      method: input.method,
      status: "pending",
      slipPath: input.slipPath ?? null,
      idempotencyKey: input.idempotencyKey,
      createdBy: input.createdBy,
    },
  });

  await writeAudit(tx, {
    orgId: input.orgId,
    action: "seed.payment.pending",
    entityType: "payment",
    entityId: payment.id,
    metadata: { amountSen: payment.amountSen },
  });

  return payment;
}

async function main() {
  console.log("Seeding local Supabase auth users...");
  const manager1 = await ensureUser("manager@ezy.test", PASSWORDS.manager, "Ezy Manager");
  const staff1 = await ensureUser("staff@ezy.test", PASSWORDS.staff, "Ezy Staff");
  const tenant1 = await ensureUser("tenant@ezy.test", PASSWORDS.tenant, "Alice Tan");
  const manager2 = await ensureUser(
    "manager@harbour.test",
    PASSWORDS.manager,
    "Harbour Manager",
  );
  const tenant2 = await ensureUser(
    "tenant@harbour.test",
    PASSWORDS.tenant,
    "Diana Lim",
  );

  await prisma.$transaction(async (tx) => {
    const org1 = await tx.organization.upsert({
      where: { slug: "ezy-living" },
      update: { name: "Ezy Living" },
      create: { name: "Ezy Living", slug: "ezy-living" },
    });
    const org2 = await tx.organization.upsert({
      where: { slug: "harbour-homes" },
      update: { name: "Harbour Homes" },
      create: { name: "Harbour Homes", slug: "harbour-homes" },
    });

    for (const membership of [
      { orgId: org1.id, userId: manager1.id, role: "manager" },
      { orgId: org1.id, userId: staff1.id, role: "staff" },
      { orgId: org1.id, userId: tenant1.id, role: "tenant" },
      { orgId: org2.id, userId: manager2.id, role: "manager" },
      { orgId: org2.id, userId: tenant2.id, role: "tenant" },
    ]) {
      await tx.membership.upsert({
        where: {
          orgId_userId: { orgId: membership.orgId, userId: membership.userId },
        },
        update: { role: membership.role },
        create: membership,
      });
    }

    const unitA1 = await tx.unit.upsert({
      where: { orgId_label: { orgId: org1.id, label: "A-01-01" } },
      update: { monthlyRentSen: 150000, address: "12 Jalan Ampang, Kuala Lumpur" },
      create: {
        orgId: org1.id,
        label: "A-01-01",
        address: "12 Jalan Ampang, Kuala Lumpur",
        monthlyRentSen: 150000,
      },
    });
    await tx.unit.upsert({
      where: { orgId_label: { orgId: org1.id, label: "A-01-02" } },
      update: { monthlyRentSen: 180000 },
      create: { orgId: org1.id, label: "A-01-02", monthlyRentSen: 180000 },
    });
    await tx.unit.upsert({
      where: { orgId_label: { orgId: org1.id, label: "B-02-01" } },
      update: { monthlyRentSen: 220000 },
      create: { orgId: org1.id, label: "B-02-01", monthlyRentSen: 220000 },
    });
    const unitH1 = await tx.unit.upsert({
      where: { orgId_label: { orgId: org2.id, label: "H-01" } },
      update: { monthlyRentSen: 120000 },
      create: { orgId: org2.id, label: "H-01", monthlyRentSen: 120000 },
    });

    const alice = await tx.tenant.upsert({
      where: { orgId_email: { orgId: org1.id, email: "tenant@ezy.test" } },
      update: { userId: tenant1.id, fullName: "Alice Tan", phone: "+60123456789" },
      create: {
        orgId: org1.id,
        userId: tenant1.id,
        fullName: "Alice Tan",
        email: "tenant@ezy.test",
        phone: "+60123456789",
      },
    });
    await tx.tenant.upsert({
      where: { orgId_email: { orgId: org1.id, email: "bob@ezy.test" } },
      update: { fullName: "Bob Lee" },
      create: {
        orgId: org1.id,
        fullName: "Bob Lee",
        email: "bob@ezy.test",
        phone: "+60198765432",
      },
    });
    const diana = await tx.tenant.upsert({
      where: { orgId_email: { orgId: org2.id, email: "tenant@harbour.test" } },
      update: { userId: tenant2.id, fullName: "Diana Lim" },
      create: {
        orgId: org2.id,
        userId: tenant2.id,
        fullName: "Diana Lim",
        email: "tenant@harbour.test",
        phone: "+60112223333",
      },
    });

    const lease1 = await ensureLease(tx, {
      orgId: org1.id,
      unitId: unitA1.id,
      tenantId: alice.id,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      monthlyRentSen: 150000,
      depositSen: 300000,
      createdBy: manager1.id,
    });

    const lease2 = await ensureLease(tx, {
      orgId: org2.id,
      unitId: unitH1.id,
      tenantId: diana.id,
      startDate: "2026-01-01",
      endDate: "2026-06-30",
      monthlyRentSen: 120000,
      depositSen: 240000,
      createdBy: manager2.id,
    });

    await ensureApprovedPayment(tx, {
      orgId: org1.id,
      leaseId: lease1.id,
      amountSen: 450000,
      method: "bank_transfer",
      idempotencyKey: "seed:org1:manager:jan",
      approvedBy: manager1.id,
      approvedAt: new Date("2026-01-05T02:00:00.000Z"),
      reference: "January deposit + rent",
    });

    await ensurePendingPayment(tx, {
      orgId: org1.id,
      leaseId: lease1.id,
      amountSen: 150000,
      method: "cash",
      idempotencyKey: "seed:org1:staff:pending",
      createdBy: staff1.id,
      slipPath: undefined,
    });

    await ensureApprovedPayment(tx, {
      orgId: org1.id,
      leaseId: lease1.id,
      amountSen: 70000,
      method: "cash",
      idempotencyKey: "seed:org1:manager:feb",
      approvedBy: manager1.id,
      approvedAt: new Date("2026-02-03T03:30:00.000Z"),
      reference: "February part payment",
    });

    await ensurePendingPayment(tx, {
      orgId: org1.id,
      leaseId: lease1.id,
      amountSen: 30000,
      method: "bank_transfer",
      idempotencyKey: "seed:org1:tenant:pending",
      createdBy: tenant1.id,
      slipPath: `${org1.id}/${lease1.id}/tenant-slip.pdf`,
    });

    await ensureApprovedPayment(tx, {
      orgId: org2.id,
      leaseId: lease2.id,
      amountSen: 240000,
      method: "bank_transfer",
      idempotencyKey: "seed:org2:manager:mar",
      approvedBy: manager2.id,
      approvedAt: new Date("2026-03-02T01:15:00.000Z"),
      reference: "Deposit",
    });

    const marchInvoice = await tx.invoice.findFirst({
      where: {
        leaseId: lease1.id,
        kind: "rent",
        periodIndex: 3,
        voidedAt: null,
      },
    });
    if (marchInvoice) {
      const pendingBill = await tx.gatewayBill.findFirst({
        where: { invoiceId: marchInvoice.id, status: "pending" },
      });
      if (!pendingBill && marchInvoice.paidSen < marchInvoice.amountSen) {
        const bill = await tx.gatewayBill.create({
          data: {
            orgId: org1.id,
            invoiceId: marchInvoice.id,
            billRef: `bill_${randomBytes(32).toString("base64url")}`,
            amountSen: marchInvoice.amountSen - marchInvoice.paidSen,
            provider: "simulated",
            status: "pending",
            expiresAt: new Date("2026-12-31T23:59:59.000Z"),
          },
        });
        await writeAudit(tx, {
          orgId: org1.id,
          action: "seed.gateway_bill.created",
          entityType: "gateway_bill",
          entityId: bill.id,
          metadata: { invoiceId: marchInvoice.id, amountSen: bill.amountSen },
        });
      }
    }

    console.log(`Seeded organizations: ${org1.slug}, ${org2.slug}`);
  });

  console.log("Seed complete.");
  console.log("Accounts (local only):");
  console.log("  manager@ezy.test / Manager123!     (manager, Ezy Living)");
  console.log("  staff@ezy.test / Staff123!         (staff, Ezy Living)");
  console.log("  tenant@ezy.test / Tenant123!       (tenant, Ezy Living)");
  console.log("  manager@harbour.test / Manager123! (manager, Harbour Homes)");
  console.log("  tenant@harbour.test / Tenant123!   (tenant, Harbour Homes)");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
