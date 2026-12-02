import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import {
  GET as listLeasesRoute,
  POST as createLeaseRoute,
} from "@/app/api/leases/route";
import { GET as leaseOptionsRoute } from "@/app/api/lease-options/route";
import { GET as sessionRoute } from "@/app/api/me/route";
import { GET as getLeaseRoute } from "@/app/api/leases/[leaseId]/route";
import { POST as createPaymentRoute } from "@/app/api/leases/[leaseId]/payments/route";
import { POST as createGatewayBillRoute } from "@/app/api/leases/[leaseId]/gateway-bills/route";
import { POST as approvePaymentRoute } from "@/app/api/payments/[paymentId]/approve/route";
import { POST as rejectPaymentRoute } from "@/app/api/payments/[paymentId]/reject/route";
import { POST as voidPaymentRoute } from "@/app/api/payments/[paymentId]/void/route";
import { GET as reportRoute } from "@/app/api/reports/collections/route";
import { POST as webhookRoute } from "@/app/api/webhooks/gateway/route";
import { generateSchedule } from "@/lib/billing";
import { signGatewayPayload } from "@/lib/gateway-service";
import { PrismaClient } from "@/generated/prisma/client";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DATABASE_URL = process.env.DATABASE_URL;
const WEBHOOK_SECRET = process.env.GATEWAY_WEBHOOK_SECRET;

const hasIntegrationEnv = Boolean(
  SUPABASE_URL && ANON_KEY && SERVICE_KEY && DATABASE_URL && WEBHOOK_SECRET,
);

const integration = hasIntegrationEnv ? describe : describe.skip;
const PASSWORD = "TestPass123!";
const RUN = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

interface ApiResult {
  status: number;
  body: unknown;
}

interface InvoiceView {
  id: string;
  kind: "deposit" | "rent";
  periodIndex: number;
  dueDate: string;
  amountSen: number;
  paidSen: number;
  status: string;
  voidedAt: string | null;
}

interface LeaseView {
  lease: { id: string; orgId: string; tenant: { id: string } };
  invoices: InvoiceView[];
  payments: Array<{
    id: string;
    amountSen: number;
    status: string;
    method: string;
    allocations: Array<{ invoiceId: string; amountSen: number }>;
  }>;
}

interface PaymentView {
  paymentId: string;
  created?: boolean;
  status: string;
  amountSen: number;
  allocations: Array<{ invoiceId: string; amountSen: number }>;
}

type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>;

function dataOf<T>(result: ApiResult): T {
  return (result.body as { data: T }).data;
}

function errorOf(result: ApiResult): {
  code: string;
  message: string;
  details?: unknown;
} {
  return (result.body as { error: { code: string; message: string; details?: unknown } })
    .error;
}

async function invoke(
  handler: unknown,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {},
  params: Record<string, string> = {},
): Promise<ApiResult> {
  const headers = new Headers(options.headers);
  if (options.token) {
    headers.set("authorization", `Bearer ${options.token}`);
  }

  let body: string | undefined;
  if (options.rawBody !== undefined) {
    body = options.rawBody;
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body);
  }
  if (body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  const request = new NextRequest(new URL(path, "http://localhost:3000"), {
    method: options.method ?? "POST",
    headers,
    body,
  });

  const response = await (handler as RouteHandler)(request, {
    params: Promise.resolve(params),
  });

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  return { status: response.status, body: parsed };
}

let prisma: PrismaClient;
let admin: ReturnType<typeof createClient>;
const createdUserIds: string[] = [];
const createdOrgIds: string[] = [];

interface Actor {
  id: string;
  email: string;
  token: string;
}

async function createActor(label: string): Promise<Actor> {
  const email = `${label}.${RUN}@test.local`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error || !data.user) {
    throw new Error(`createUser(${label}) failed: ${error?.message ?? "unknown"}`);
  }
  createdUserIds.push(data.user.id);

  const client = createClient(SUPABASE_URL!, ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signIn = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (signIn.error || !signIn.data.session) {
    throw new Error(`signIn(${label}) failed: ${signIn.error?.message ?? "no session"}`);
  }

  return { id: data.user.id, email, token: signIn.data.session.access_token };
}

let manager: Actor;
let staff: Actor;
let tenantA: Actor;
let tenantB: Actor;
let outsider: Actor;

let orgId: string;
let otherOrgId: string;
let unitMainId: string;
let unitGatewayId: string;
let unitFutureId: string;
let unitExpiredId: string;
let tenantAId: string;
let tenantBId: string;
let mainLeaseId: string;
let gatewayLeaseId: string;
let futureLeaseId: string;
let expiredLeaseId: string;
let otherLeaseId: string;
let mainInvoices: InvoiceView[];
let tenantPaymentId: string;
let staffPaymentId: string;
let bulkPaymentId: string;

function invoiceBy(
  invoices: InvoiceView[],
  kind: "deposit" | "rent",
  periodIndex: number,
): InvoiceView {
  const invoice = invoices.find(
    (entry) => entry.kind === kind && entry.periodIndex === periodIndex,
  );
  if (!invoice) {
    throw new Error(`Missing ${kind} invoice ${periodIndex}`);
  }
  return invoice;
}

async function getLease(token: string, leaseId: string): Promise<LeaseView> {
  const result = await invoke(
    getLeaseRoute,
    `/api/leases/${leaseId}`,
    { method: "GET", token },
    { leaseId },
  );
  expect(result.status).toBe(200);
  return dataOf<LeaseView>(result);
}

async function directLease(input: {
  orgId: string;
  unitId: string;
  tenantId: string;
  createdBy: string;
  startDate: string;
  endDate: string;
  monthlyRentSen: number;
  depositSen: number;
}): Promise<string> {
  const schedule = generateSchedule({
    startDate: input.startDate,
    endDate: input.endDate,
    monthlyRentSen: input.monthlyRentSen,
    depositSen: input.depositSen,
  });
  const lease = await prisma.lease.create({
    data: {
      orgId: input.orgId,
      unitId: input.unitId,
      tenantId: input.tenantId,
      startDate: new Date(`${input.startDate}T00:00:00.000Z`),
      endDate: new Date(`${input.endDate}T00:00:00.000Z`),
      monthlyRentSen: input.monthlyRentSen,
      depositSen: input.depositSen,
      status: "active",
      createdBy: input.createdBy,
    },
  });
  await prisma.invoice.createMany({
    data: schedule.map((entry) => ({
      orgId: input.orgId,
      leaseId: lease.id,
      kind: entry.kind,
      periodIndex: entry.periodIndex,
      periodStart: new Date(`${entry.periodStart}T00:00:00.000Z`),
      periodEnd: new Date(`${entry.periodEnd}T00:00:00.000Z`),
      dueDate: new Date(`${entry.dueDate}T00:00:00.000Z`),
      amountSen: entry.amountSen,
    })),
  });
  return lease.id;
}

beforeAll(async () => {
  if (!hasIntegrationEnv) {
    return;
  }

  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: DATABASE_URL! }),
  });
  admin = createClient(SUPABASE_URL!, SERVICE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  manager = await createActor("manager");
  staff = await createActor("staff");
  tenantA = await createActor("tenant-a");
  tenantB = await createActor("tenant-b");
  outsider = await createActor("outsider");

  const suffix = RUN.slice(-8);
  const org = await prisma.organization.create({
    data: { name: `Test Org ${suffix}`, slug: `test-org-${RUN}` },
  });
  const otherOrg = await prisma.organization.create({
    data: { name: `Other Org ${suffix}`, slug: `other-org-${RUN}` },
  });
  orgId = org.id;
  otherOrgId = otherOrg.id;
  createdOrgIds.push(org.id, otherOrg.id);

  await prisma.membership.createMany({
    data: [
      { orgId: org.id, userId: manager.id, role: "manager" },
      { orgId: org.id, userId: staff.id, role: "staff" },
      { orgId: org.id, userId: tenantA.id, role: "tenant" },
      { orgId: org.id, userId: tenantB.id, role: "tenant" },
      { orgId: otherOrg.id, userId: outsider.id, role: "manager" },
    ],
  });

  const unitMain = await prisma.unit.create({
    data: { orgId: org.id, label: "MAIN", monthlyRentSen: 100000 },
  });
  const unitGateway = await prisma.unit.create({
    data: { orgId: org.id, label: "GATEWAY", monthlyRentSen: 90000 },
  });
  const unitFuture = await prisma.unit.create({
    data: { orgId: org.id, label: "FUTURE", monthlyRentSen: 50000 },
  });
  const unitExpired = await prisma.unit.create({
    data: { orgId: org.id, label: "EXPIRED", monthlyRentSen: 40000 },
  });
  const unitOther = await prisma.unit.create({
    data: { orgId: org.id, label: "OTHER", monthlyRentSen: 120000 },
  });
  unitMainId = unitMain.id;
  unitGatewayId = unitGateway.id;
  unitFutureId = unitFuture.id;
  unitExpiredId = unitExpired.id;

  const tenantARow = await prisma.tenant.create({
    data: {
      orgId: org.id,
      userId: tenantA.id,
      fullName: "Tenant A",
      email: `tenant-a.${RUN}@test.local`,
    },
  });
  const tenantBRow = await prisma.tenant.create({
    data: {
      orgId: org.id,
      userId: tenantB.id,
      fullName: "Tenant B",
      email: `tenant-b.${RUN}@test.local`,
    },
  });
  tenantAId = tenantARow.id;
  tenantBId = tenantBRow.id;

  otherLeaseId = await directLease({
    orgId: org.id,
    unitId: unitOther.id,
    tenantId: tenantBRow.id,
    createdBy: manager.id,
    startDate: "2026-01-01",
    endDate: "2026-03-31",
    monthlyRentSen: 120000,
    depositSen: 0,
  });

  const otherUnit = await prisma.unit.create({
    data: { orgId: otherOrg.id, label: "OUT", monthlyRentSen: 80000 },
  });
  const otherTenant = await prisma.tenant.create({
    data: {
      orgId: otherOrg.id,
      userId: outsider.id,
      fullName: "Outsider Tenant",
      email: `outsider-tenant.${RUN}@test.local`,
    },
  });
  await directLease({
    orgId: otherOrg.id,
    unitId: otherUnit.id,
    tenantId: otherTenant.id,
    createdBy: outsider.id,
    startDate: "2026-01-01",
    endDate: "2026-01-31",
    monthlyRentSen: 80000,
    depositSen: 0,
  });
}, 120000);

afterAll(async () => {
  if (!hasIntegrationEnv) {
    return;
  }

  try {
    if (createdOrgIds.length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
        for (const id of createdOrgIds) {
          await tx.$executeRawUnsafe(
            `delete from public.audit_log where org_id = '${id}'::uuid`,
          );
        }
        await tx.paymentAllocation.deleteMany({
          where: { orgId: { in: createdOrgIds } },
        });
        await tx.gatewayBill.deleteMany({ where: { orgId: { in: createdOrgIds } } });
        await tx.payment.deleteMany({ where: { orgId: { in: createdOrgIds } } });
        await tx.invoice.deleteMany({ where: { orgId: { in: createdOrgIds } } });
        await tx.lease.deleteMany({ where: { orgId: { in: createdOrgIds } } });
        await tx.unit.deleteMany({ where: { orgId: { in: createdOrgIds } } });
        await tx.tenant.deleteMany({ where: { orgId: { in: createdOrgIds } } });
        await tx.membership.deleteMany({
          where: { orgId: { in: createdOrgIds } },
        });
        await tx.organization.deleteMany({
          where: { id: { in: createdOrgIds } },
        });
      });
    }
  } catch (error) {
    console.error("Integration cleanup failed", error);
  }

  for (const id of createdUserIds) {
    await admin.auth.admin.deleteUser(id).catch(() => undefined);
  }
  await prisma.$disconnect();
}, 120000);

integration("HTTP API integration", () => {
  it("enforces authentication, roles, validation and creates leases", async () => {
    const input = {
      unitId: unitMainId,
      tenantId: tenantAId,
      startDate: "2026-01-01",
      endDate: "2026-03-31",
      depositSen: 30000,
    };

    const anonymous = await invoke(createLeaseRoute, "/api/leases", { body: input });
    expect(anonymous.status).toBe(401);

    const staffAttempt = await invoke(createLeaseRoute, "/api/leases", {
      token: staff.token,
      body: input,
    });
    expect(staffAttempt.status).toBe(403);

    const invalidDate = await invoke(createLeaseRoute, "/api/leases", {
      token: manager.token,
      body: { ...input, startDate: "2026-02-30" },
    });
    expect(invalidDate.status).toBe(400);
    expect(errorOf(invalidDate).code).toBe("validation_error");

    const created = await invoke(createLeaseRoute, "/api/leases", {
      token: manager.token,
      body: input,
    });
    expect(created.status).toBe(201);
    const createdData = dataOf<{ leaseId: string; invoiceCount: number }>(created);
    expect(createdData.invoiceCount).toBe(4);
    mainLeaseId = createdData.leaseId;

    const duplicate = await invoke(createLeaseRoute, "/api/leases", {
      token: manager.token,
      body: input,
    });
    expect(duplicate.status).toBe(409);

    const gateway = await invoke(createLeaseRoute, "/api/leases", {
      token: manager.token,
      body: {
        unitId: unitGatewayId,
        tenantId: tenantBId,
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        depositSen: 0,
      },
    });
    expect(gateway.status).toBe(201);
    gatewayLeaseId = dataOf<{ leaseId: string }>(gateway).leaseId;

    const future = await invoke(createLeaseRoute, "/api/leases", {
      token: manager.token,
      body: {
        unitId: unitFutureId,
        tenantId: tenantBId,
        startDate: "2026-12-01",
        endDate: "2026-12-31",
        depositSen: 0,
      },
    });
    expect(future.status).toBe(201);
    futureLeaseId = dataOf<{ leaseId: string }>(future).leaseId;

    const expired = await invoke(createLeaseRoute, "/api/leases", {
      token: manager.token,
      body: {
        unitId: unitExpiredId,
        tenantId: tenantBId,
        startDate: "2026-02-01",
        endDate: "2026-02-28",
        depositSen: 0,
      },
    });
    expect(expired.status).toBe(201);
    expiredLeaseId = dataOf<{ leaseId: string }>(expired).leaseId;

    const detail = await getLease(manager.token, mainLeaseId);
    mainInvoices = detail.invoices;
    expect(mainInvoices).toHaveLength(4);
    expect(invoiceBy(mainInvoices, "deposit", 0).amountSen).toBe(30000);
    expect(invoiceBy(mainInvoices, "rent", 1).amountSen).toBe(100000);
    expect(mainInvoices.every((invoice) => invoice.status === "overdue")).toBe(true);

    const staffDetail = await getLease(staff.token, mainLeaseId);
    expect(staffDetail.lease.id).toBe(mainLeaseId);

    const tenantDetail = await getLease(tenantA.token, mainLeaseId);
    expect(tenantDetail.lease.id).toBe(mainLeaseId);

    const ownOtherLease = await getLease(tenantB.token, otherLeaseId);
    expect(ownOtherLease.lease.id).toBe(otherLeaseId);

    const otherTenantLease = await invoke(
      getLeaseRoute,
      `/api/leases/${otherLeaseId}`,
      { method: "GET", token: tenantA.token },
      { leaseId: otherLeaseId },
    );
    expect(otherTenantLease.status).toBe(404);

    const otherTenant = await invoke(
      getLeaseRoute,
      `/api/leases/${mainLeaseId}`,
      { method: "GET", token: tenantB.token },
      { leaseId: mainLeaseId },
    );
    expect(otherTenant.status).toBe(404);

    const otherOrg = await invoke(
      getLeaseRoute,
      `/api/leases/${mainLeaseId}`,
      { method: "GET", token: outsider.token },
      { leaseId: mainLeaseId },
    );
    expect(otherOrg.status).toBe(404);

    const unknownLeaseId = randomUUID();
    const unknown = await invoke(
      getLeaseRoute,
      `/api/leases/${unknownLeaseId}`,
      { method: "GET", token: manager.token },
      { leaseId: unknownLeaseId },
    );
    expect(unknown.status).toBe(404);
  });

  it("reads sessions, scopes lease lists and restricts lease options", async () => {
    const anonymous = await invoke(sessionRoute, "/api/me", { method: "GET" });
    expect(anonymous.status).toBe(401);

    const me = await invoke(sessionRoute, "/api/me", {
      method: "GET",
      token: manager.token,
    });
    expect(me.status).toBe(200);
    const summary = dataOf<{
      user: { id: string; email: string };
      memberships: Array<{ organizationId: string; role: string }>;
    }>(me);
    expect(summary.user.id).toBe(manager.id);
    expect(summary.memberships).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ organizationId: orgId, role: "manager" }),
      ]),
    );

    const anonymousList = await invoke(
      listLeasesRoute,
      `/api/leases?organizationId=${orgId}`,
      { method: "GET" },
    );
    expect(anonymousList.status).toBe(401);

    const managerList = await invoke(
      listLeasesRoute,
      `/api/leases?organizationId=${orgId}`,
      { method: "GET", token: manager.token },
    );
    expect(managerList.status).toBe(200);
    const managerLeases = dataOf<Array<{ id: string; organizationId: string }>>(managerList);
    expect(managerLeases.map((lease) => lease.id)).toEqual(
      expect.arrayContaining([mainLeaseId, otherLeaseId, gatewayLeaseId, futureLeaseId]),
    );
    expect(managerLeases.every((lease) => lease.organizationId === orgId)).toBe(true);

    const tenantList = await invoke(
      listLeasesRoute,
      `/api/leases?organizationId=${orgId}`,
      { method: "GET", token: tenantA.token },
    );
    const tenantLeases = dataOf<
      Array<{ id: string; tenant: { id: string } }>
    >(tenantList);
    expect(tenantLeases.map((lease) => lease.id)).toEqual([mainLeaseId]);
    expect(tenantLeases[0].tenant.id).toBe(tenantAId);

    const crossOrgList = await invoke(
      listLeasesRoute,
      `/api/leases?organizationId=${otherOrgId}`,
      { method: "GET", token: manager.token },
    );
    expect(crossOrgList.status).toBe(404);

    const managerOptions = await invoke(
      leaseOptionsRoute,
      `/api/lease-options?organizationId=${orgId}`,
      { method: "GET", token: manager.token },
    );
    expect(managerOptions.status).toBe(200);
    const options = dataOf<{
      organization: { id: string };
      units: Array<{ id: string }>;
      tenants: Array<{ id: string }>;
    }>(managerOptions);
    expect(options.organization.id).toBe(orgId);
    expect(options.units.some((unit) => unit.id === unitMainId)).toBe(false);
    expect(options.tenants.some((tenant) => tenant.id === tenantAId)).toBe(true);

    const staffOptions = await invoke(
      leaseOptionsRoute,
      `/api/lease-options?organizationId=${orgId}`,
      { method: "GET", token: staff.token },
    );
    expect(staffOptions.status).toBe(403);

    const tenantOptions = await invoke(
      leaseOptionsRoute,
      `/api/lease-options?organizationId=${orgId}`,
      { method: "GET", token: tenantA.token },
    );
    expect(tenantOptions.status).toBe(403);
  });

  it("validates payment submissions and supports idempotency", async () => {
    const base = {
      amountSen: 10000,
      method: "bank_transfer",
      slipPath: `${orgId}/${mainLeaseId}/slip.png`,
    };

    const tenantCash = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: tenantA.token, body: { ...base, method: "cash" } },
      { leaseId: mainLeaseId },
    );
    expect(tenantCash.status).toBe(403);

    const missingSlip = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: tenantA.token, body: { amountSen: 10000, method: "bank_transfer" } },
      { leaseId: mainLeaseId },
    );
    expect(missingSlip.status).toBe(400);

    const badSlip = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      {
        token: tenantA.token,
        body: { ...base, slipPath: `${orgId}/other-lease/slip.png` },
      },
      { leaseId: mainLeaseId },
    );
    expect(badSlip.status).toBe(400);

    const invalidAmount = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: staff.token, body: { amountSen: 0, method: "cash" } },
      { leaseId: mainLeaseId },
    );
    expect(invalidAmount.status).toBe(400);

    const unknownField = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      {
        token: staff.token,
        body: { amountSen: 1000, method: "cash", status: "approved" },
      },
      { leaseId: mainLeaseId },
    );
    expect(unknownField.status).toBe(400);

    const malformed = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: staff.token, rawBody: "{" },
      { leaseId: mainLeaseId },
    );
    expect(malformed.status).toBe(400);

    const wrongType = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      {
        token: staff.token,
        rawBody: JSON.stringify({ amountSen: 1000, method: "cash" }),
        headers: { "content-type": "text/plain" },
      },
      { leaseId: mainLeaseId },
    );
    expect(wrongType.status).toBe(415);

    const overBalance = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: manager.token, body: { amountSen: 99999999, method: "cash" } },
      { leaseId: mainLeaseId },
    );
    expect(overBalance.status).toBe(422);
    expect(errorOf(overBalance).code).toBe("amount_exceeds_outstanding");

    const tenantPayment = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: tenantA.token, body: base },
      { leaseId: mainLeaseId },
    );
    expect(tenantPayment.status).toBe(201);
    tenantPaymentId = dataOf<PaymentView>(tenantPayment).paymentId;
    expect(dataOf<PaymentView>(tenantPayment).status).toBe("pending");

    const idempotencyKey = `staff-${RUN}`;
    const staffPayment = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      {
        token: staff.token,
        body: { amountSen: 50000, method: "cash", idempotencyKey },
      },
      { leaseId: mainLeaseId },
    );
    expect(staffPayment.status).toBe(201);
    staffPaymentId = dataOf<PaymentView>(staffPayment).paymentId;

    const replay = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      {
        token: staff.token,
        body: { amountSen: 50000, method: "cash", idempotencyKey },
      },
      { leaseId: mainLeaseId },
    );
    expect(replay.status).toBe(200);
    const replayData = dataOf<PaymentView>(replay);
    expect(replayData.created).toBe(false);
    expect(replayData.paymentId).toBe(staffPaymentId);

    const keyTheft = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      {
        token: tenantA.token,
        body: { ...base, amountSen: 50000, idempotencyKey },
      },
      { leaseId: mainLeaseId },
    );
    expect(keyTheft.status).toBe(409);

    const detail = await getLease(manager.token, mainLeaseId);
    expect(detail.payments.filter((payment) => payment.status === "pending")).toHaveLength(2);
  });

  it("approves, rejects and voids payments with allocation guards", async () => {
    const tenantApprove = await invoke(
      approvePaymentRoute,
      `/api/payments/${tenantPaymentId}/approve`,
      { token: tenantA.token },
      { paymentId: tenantPaymentId },
    );
    expect(tenantApprove.status).toBe(403);

    const staffApprove = await invoke(
      approvePaymentRoute,
      `/api/payments/${staffPaymentId}/approve`,
      { token: staff.token },
      { paymentId: staffPaymentId },
    );
    expect(staffApprove.status).toBe(403);

    const managerApprove = await invoke(
      approvePaymentRoute,
      `/api/payments/${staffPaymentId}/approve`,
      { token: manager.token },
      { paymentId: staffPaymentId },
    );
    expect(managerApprove.status).toBe(200);
    const approved = dataOf<PaymentView>(managerApprove);
    expect(approved.status).toBe("approved");
    expect(approved.allocations).toEqual([
      { invoiceId: invoiceBy(mainInvoices, "deposit", 0).id, amountSen: 30000 },
      { invoiceId: invoiceBy(mainInvoices, "rent", 1).id, amountSen: 20000 },
    ]);

    const tenantApproved = await invoke(
      approvePaymentRoute,
      `/api/payments/${tenantPaymentId}/approve`,
      { token: manager.token },
      { paymentId: tenantPaymentId },
    );
    expect(tenantApproved.status).toBe(200);
    expect(dataOf<PaymentView>(tenantApproved).allocations).toEqual([
      { invoiceId: invoiceBy(mainInvoices, "rent", 1).id, amountSen: 10000 },
    ]);

    const pendingForReject = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: staff.token, body: { amountSen: 25000, method: "cash" } },
      { leaseId: mainLeaseId },
    );
    expect(pendingForReject.status).toBe(201);
    const rejectedId = dataOf<PaymentView>(pendingForReject).paymentId;

    const rejected = await invoke(
      rejectPaymentRoute,
      `/api/payments/${rejectedId}/reject`,
      { token: manager.token, body: { reason: "Unreadable receipt" } },
      { paymentId: rejectedId },
    );
    expect(rejected.status).toBe(200);
    expect(dataOf<PaymentView>(rejected).status).toBe("rejected");

    const approveRejected = await invoke(
      approvePaymentRoute,
      `/api/payments/${rejectedId}/approve`,
      { token: manager.token },
      { paymentId: rejectedId },
    );
    expect(approveRejected.status).toBe(409);

    const voidRejected = await invoke(
      voidPaymentRoute,
      `/api/payments/${rejectedId}/void`,
      { token: manager.token },
      { paymentId: rejectedId },
    );
    expect(voidRejected.status).toBe(409);

    const pendingForVoid = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: staff.token, body: { amountSen: 15000, method: "cash" } },
      { leaseId: mainLeaseId },
    );
    expect(pendingForVoid.status).toBe(201);
    const voidId = dataOf<PaymentView>(pendingForVoid).paymentId;

    const voided = await invoke(
      voidPaymentRoute,
      `/api/payments/${voidId}/void`,
      { token: manager.token, body: { reason: "Duplicate submission" } },
      { paymentId: voidId },
    );
    expect(voided.status).toBe(200);
    expect(dataOf<PaymentView>(voided).status).toBe("void");

    const approveVoid = await invoke(
      approvePaymentRoute,
      `/api/payments/${voidId}/approve`,
      { token: manager.token },
      { paymentId: voidId },
    );
    expect(approveVoid.status).toBe(409);

    const voidAgain = await invoke(
      voidPaymentRoute,
      `/api/payments/${voidId}/void`,
      { token: manager.token },
      { paymentId: voidId },
    );
    expect(voidAgain.status).toBe(409);

    const managerPayment = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: manager.token, body: { amountSen: 20000, method: "cash" } },
      { leaseId: mainLeaseId },
    );
    expect(managerPayment.status).toBe(201);
    const managerPaymentId = dataOf<PaymentView>(managerPayment).paymentId;
    expect(dataOf<PaymentView>(managerPayment).allocations).toEqual([
      { invoiceId: invoiceBy(mainInvoices, "rent", 1).id, amountSen: 20000 },
    ]);

    const reversed = await invoke(
      voidPaymentRoute,
      `/api/payments/${managerPaymentId}/void`,
      { token: manager.token, body: { reason: "Bank rejected" } },
      { paymentId: managerPaymentId },
    );
    expect(reversed.status).toBe(200);

    const afterReversal = await getLease(manager.token, mainLeaseId);
    expect(
      afterReversal.invoices.find(
        (invoice) => invoice.id === invoiceBy(mainInvoices, "rent", 1).id,
      )?.paidSen,
    ).toBe(30000);
    expect(
      afterReversal.payments.find((payment) => payment.id === managerPaymentId)
        ?.allocations,
    ).toEqual([]);

    const bulkPayment = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: manager.token, body: { amountSen: 160000, method: "bank_transfer" } },
      { leaseId: mainLeaseId },
    );
    expect(bulkPayment.status).toBe(201);
    const bulk = dataOf<PaymentView>(bulkPayment);
    expect(bulk.allocations).toEqual([
      { invoiceId: invoiceBy(mainInvoices, "rent", 1).id, amountSen: 70000 },
      { invoiceId: invoiceBy(mainInvoices, "rent", 2).id, amountSen: 90000 },
    ]);
    bulkPaymentId = bulk.paymentId;
  });

  it("serialises concurrent approvals and reports collections by month", async () => {
    const first = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: staff.token, body: { amountSen: 110000, method: "cash" } },
      { leaseId: mainLeaseId },
    );
    const second = await invoke(
      createPaymentRoute,
      `/api/leases/${mainLeaseId}/payments`,
      { token: staff.token, body: { amountSen: 110000, method: "cash" } },
      { leaseId: mainLeaseId },
    );
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const firstId = dataOf<PaymentView>(first).paymentId;
    const secondId = dataOf<PaymentView>(second).paymentId;

    const results = await Promise.all([
      invoke(
        approvePaymentRoute,
        `/api/payments/${firstId}/approve`,
        { token: manager.token },
        { paymentId: firstId },
      ),
      invoke(
        approvePaymentRoute,
        `/api/payments/${secondId}/approve`,
        { token: manager.token },
        { paymentId: secondId },
      ),
    ]);

    const statuses = results.map((result) => result.status).sort();
    expect(statuses).toEqual([200, 422]);
    const failed = results.find((result) => result.status === 422);
    expect(errorOf(failed!).code).toBe("insufficient_outstanding");

    const winner = results.find((result) => result.status === 200);
    const winnerId = dataOf<PaymentView>(winner!).paymentId;
    const winnerAllocations = dataOf<PaymentView>(winner!).allocations;
    expect(winnerAllocations).toEqual([
      { invoiceId: invoiceBy(mainInvoices, "rent", 2).id, amountSen: 10000 },
      { invoiceId: invoiceBy(mainInvoices, "rent", 3).id, amountSen: 100000 },
    ]);

    const detail = await getLease(manager.token, mainLeaseId);
    expect(invoiceBy(detail.invoices, "rent", 2).paidSen).toBe(100000);
    expect(invoiceBy(detail.invoices, "rent", 3).paidSen).toBe(100000);
    expect(
      detail.payments.filter((payment) => payment.status === "pending"),
    ).toHaveLength(1);

    await prisma.payment.updateMany({
      where: {
        orgId,
        id: { in: [staffPaymentId, tenantPaymentId] },
      },
      data: { approvedAt: new Date("2025-12-15T04:00:00.000Z") },
    });
    await prisma.payment.update({
      where: { id: bulkPaymentId },
      data: { approvedAt: new Date("2026-01-15T04:00:00.000Z") },
    });
    await prisma.payment.update({
      where: { id: winnerId },
      data: { approvedAt: new Date("2026-02-10T04:00:00.000Z") },
    });

    const report = await invoke(
      reportRoute,
      `/api/reports/collections?from=2026-01&to=2026-03&organizationId=${orgId}`,
      { method: "GET", token: manager.token },
    );
    expect(report.status).toBe(200);
    const reportData = dataOf<{
      organizationId: string;
      totalSen: number;
      paymentCount: number;
      currency: string;
      months: Array<{ month: string; totalSen: number; paymentCount: number }>;
    }>(report);
    expect(reportData.organizationId).toBe(orgId);
    expect(reportData.currency).toBe("MYR");
    expect(reportData.totalSen).toBe(270000);
    expect(reportData.paymentCount).toBe(2);
    expect(reportData.months).toEqual([
      { month: "2026-01", totalSen: 160000, paymentCount: 1 },
      { month: "2026-02", totalSen: 110000, paymentCount: 1 },
      { month: "2026-03", totalSen: 0, paymentCount: 0 },
    ]);

    const defaultOrgReport = await invoke(
      reportRoute,
      "/api/reports/collections?from=2026-01&to=2026-03",
      { method: "GET", token: manager.token },
    );
    expect(defaultOrgReport.status).toBe(200);
    expect(dataOf<{ organizationId: string }>(defaultOrgReport).organizationId).toBe(
      orgId,
    );

    const staffReport = await invoke(
      reportRoute,
      `/api/reports/collections?from=2026-01&to=2026-03&organizationId=${orgId}`,
      { method: "GET", token: staff.token },
    );
    expect(staffReport.status).toBe(200);

    const tenantReport = await invoke(
      reportRoute,
      `/api/reports/collections?from=2026-01&to=2026-03&organizationId=${orgId}`,
      { method: "GET", token: tenantA.token },
    );
    expect(tenantReport.status).toBe(403);

    const foreignReport = await invoke(
      reportRoute,
      `/api/reports/collections?from=2026-01&to=2026-03&organizationId=${orgId}`,
      { method: "GET", token: outsider.token },
    );
    expect(foreignReport.status).toBe(404);

    const reversedRange = await invoke(
      reportRoute,
      "/api/reports/collections?from=2026-03&to=2026-01",
      { method: "GET", token: manager.token },
    );
    expect(reversedRange.status).toBe(400);

    const badMonth = await invoke(
      reportRoute,
      "/api/reports/collections?from=2026-13&to=2026-12",
      { method: "GET", token: manager.token },
    );
    expect(badMonth.status).toBe(400);
  });

  it("settles signed gateway webhooks exactly once", async () => {
    const lease = await getLease(manager.token, gatewayLeaseId);
    const invoice = invoiceBy(lease.invoices, "rent", 1);

    const tenantAttempt = await invoke(
      createGatewayBillRoute,
      `/api/leases/${gatewayLeaseId}/gateway-bills`,
      { token: tenantB.token, body: { invoiceId: invoice.id } },
      { leaseId: gatewayLeaseId },
    );
    expect(tenantAttempt.status).toBe(403);

    const billResponse = await invoke(
      createGatewayBillRoute,
      `/api/leases/${gatewayLeaseId}/gateway-bills`,
      { token: staff.token, body: { invoiceId: invoice.id } },
      { leaseId: gatewayLeaseId },
    );
    expect(billResponse.status).toBe(201);
    const bill = dataOf<{
      billId: string;
      billRef: string;
      amountSen: number;
      status: string;
      created: boolean;
    }>(billResponse);
    expect(bill.amountSen).toBe(90000);
    expect(bill.status).toBe("pending");
    expect(bill.created).toBe(true);

    const existingBill = await invoke(
      createGatewayBillRoute,
      `/api/leases/${gatewayLeaseId}/gateway-bills`,
      { token: staff.token, body: { invoiceId: invoice.id } },
      { leaseId: gatewayLeaseId },
    );
    expect(existingBill.status).toBe(200);
    expect(dataOf<{ billRef: string; created: boolean }>(existingBill)).toMatchObject({
      billRef: bill.billRef,
      created: false,
    });

    const payload = {
      eventId: `event_${RUN}`,
      billRef: bill.billRef,
      amountSen: 90000,
      status: "paid" as const,
      paidAt: "2026-10-25T02:00:00.000Z",
    };
    const rawBody = JSON.stringify(payload);
    const signature = `sha256=${signGatewayPayload(rawBody, WEBHOOK_SECRET!)}`;

    const invalidSignature = await invoke(webhookRoute, "/api/webhooks/gateway", {
      rawBody,
      headers: { "x-gateway-signature": "sha256=" + "0".repeat(64) },
    });
    expect(invalidSignature.status).toBe(401);

    const mismatchedRaw = JSON.stringify({ ...payload, amountSen: 89999 });
    const mismatchedSignature = `sha256=${signGatewayPayload(mismatchedRaw, WEBHOOK_SECRET!)}`;
    const mismatched = await invoke(webhookRoute, "/api/webhooks/gateway", {
      rawBody: mismatchedRaw,
      headers: { "x-gateway-signature": mismatchedSignature },
    });
    expect(mismatched.status).toBe(400);

    const settled = await invoke(webhookRoute, "/api/webhooks/gateway", {
      rawBody,
      headers: { "x-gateway-signature": signature },
    });
    expect(settled.status).toBe(200);
    const settlement = dataOf<{
      billId: string;
      paymentId: string;
      duplicate: boolean;
    }>(settled);
    expect(settlement.duplicate).toBe(false);

    const duplicate = await invoke(webhookRoute, "/api/webhooks/gateway", {
      rawBody,
      headers: { "x-gateway-signature": signature },
    });
    expect(duplicate.status).toBe(200);
    expect(dataOf<{ duplicate: boolean; paymentId: string }>(duplicate)).toMatchObject({
      duplicate: true,
      paymentId: settlement.paymentId,
    });

    const settledLease = await getLease(manager.token, gatewayLeaseId);
    expect(invoiceBy(settledLease.invoices, "rent", 1).paidSen).toBe(90000);
    expect(
      settledLease.payments.find((payment) => payment.id === settlement.paymentId),
    ).toMatchObject({ status: "approved", method: "gateway" });

    const payAgain = await invoke(
      createGatewayBillRoute,
      `/api/leases/${gatewayLeaseId}/gateway-bills`,
      { token: staff.token, body: { invoiceId: invoice.id } },
      { leaseId: gatewayLeaseId },
    );
    expect(payAgain.status).toBe(422);
    expect(errorOf(payAgain).code).toBe("invoice_paid");

    const futureLease = await getLease(manager.token, futureLeaseId);
    const futureInvoice = invoiceBy(futureLease.invoices, "rent", 1);
    const futureBill = await invoke(
      createGatewayBillRoute,
      `/api/leases/${futureLeaseId}/gateway-bills`,
      { token: staff.token, body: { invoiceId: futureInvoice.id } },
      { leaseId: futureLeaseId },
    );
    expect(futureBill.status).toBe(422);
    expect(errorOf(futureBill).code).toBe("invoice_not_due");

    const expiredLease = await getLease(manager.token, expiredLeaseId);
    const expiredInvoice = invoiceBy(expiredLease.invoices, "rent", 1);
    const expiredBillResponse = await invoke(
      createGatewayBillRoute,
      `/api/leases/${expiredLeaseId}/gateway-bills`,
      { token: staff.token, body: { invoiceId: expiredInvoice.id } },
      { leaseId: expiredLeaseId },
    );
    expect(expiredBillResponse.status).toBe(201);
    const expiredBill = dataOf<{ billRef: string }>(expiredBillResponse);
    await prisma.gatewayBill.updateMany({
      where: { billRef: expiredBill.billRef },
      data: { expiresAt: new Date("2020-01-01T00:00:00.000Z") },
    });

    const expiredPayload = {
      eventId: `event_expired_${RUN}`,
      billRef: expiredBill.billRef,
      amountSen: 40000,
      status: "paid" as const,
      paidAt: "2026-10-25T02:00:00.000Z",
    };
    const expiredRaw = JSON.stringify(expiredPayload);
    const expired = await invoke(webhookRoute, "/api/webhooks/gateway", {
      rawBody: expiredRaw,
      headers: {
        "x-gateway-signature": `sha256=${signGatewayPayload(expiredRaw, WEBHOOK_SECRET!)}`,
      },
    });
    expect(expired.status).toBe(409);

    const unknownPayload = {
      eventId: `event_unknown_${RUN}`,
      billRef: `bill_unknown_${RUN}${"x".repeat(24)}`,
      amountSen: 100,
      status: "paid" as const,
      paidAt: "2026-10-25T02:00:00.000Z",
    };
    const unknownRaw = JSON.stringify(unknownPayload);
    const unknown = await invoke(webhookRoute, "/api/webhooks/gateway", {
      rawBody: unknownRaw,
      headers: {
        "x-gateway-signature": `sha256=${signGatewayPayload(unknownRaw, WEBHOOK_SECRET!)}`,
      },
    });
    expect(unknown.status).toBe(404);
  });

  it("enforces RLS, private storage and append-only audit history", async () => {
    async function restGet(path: string, token?: string): Promise<{
      status: number;
      rows: Array<Record<string, unknown>>;
    }> {
      const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        headers: {
          apikey: ANON_KEY!,
          authorization: `Bearer ${token ?? ANON_KEY!}`,
        },
      });
      let rows: Array<Record<string, unknown>> = [];
      try {
        const parsed = (await response.json()) as unknown;
        if (Array.isArray(parsed)) {
          rows = parsed as Array<Record<string, unknown>>;
        }
      } catch {
        rows = [];
      }
      return { status: response.status, rows };
    }

    const anonymous = await restGet("invoices?select=id,org_id&limit=100");
    expect(anonymous.status === 401 || anonymous.status === 403 || anonymous.rows.length === 0).toBe(
      true,
    );

    const tenantInvoices = await restGet(
      "invoices?select=id,org_id,lease_id&limit=100",
      tenantA.token,
    );
    expect(tenantInvoices.status).toBe(200);
    const mainInvoiceIds = new Set(mainInvoices.map((invoice) => invoice.id));
    expect(tenantInvoices.rows.length).toBeGreaterThan(0);
    expect(
      tenantInvoices.rows.every((row) => mainInvoiceIds.has(String(row.id))),
    ).toBe(true);

    const managerInvoices = await restGet(
      "invoices?select=id,org_id&limit=1000",
      manager.token,
    );
    expect(managerInvoices.status).toBe(200);
    expect(managerInvoices.rows.some((row) => row.org_id === orgId)).toBe(true);
    expect(managerInvoices.rows.some((row) => row.org_id === otherOrgId)).toBe(false);

    const outsiderInvoices = await restGet(
      "invoices?select=id,org_id&limit=1000",
      outsider.token,
    );
    expect(outsiderInvoices.status).toBe(200);
    expect(outsiderInvoices.rows.every((row) => row.org_id === otherOrgId)).toBe(true);

    const directWrite = await fetch(`${SUPABASE_URL}/rest/v1/invoices`, {
      method: "POST",
      headers: {
        apikey: ANON_KEY!,
        authorization: `Bearer ${tenantA.token}`,
        "content-type": "application/json",
        prefer: "return=minimal",
      },
      body: JSON.stringify({
        org_id: orgId,
        lease_id: mainLeaseId,
        kind: "rent",
        period_index: 99,
        period_start: "2026-01-01",
        period_end: "2026-01-31",
        due_date: "2026-01-01",
        amount_sen: 1,
      }),
    });
    expect([401, 403]).toContain(directWrite.status);

    const buckets = await prisma.$queryRaw<Array<{ public: boolean }>>`
      select public from storage.buckets where id = 'payment-slips'
    `;
    expect(buckets).toHaveLength(1);
    expect(buckets[0].public).toBe(false);

    const policies = await prisma.$queryRaw<Array<{ policyname: string }>>`
      select policyname from pg_policies
      where schemaname = 'storage'
        and tablename = 'objects'
        and policyname like 'payment_slips_%'
      order by policyname
    `;
    expect(policies.map((policy) => policy.policyname)).toEqual([
      "payment_slips_delete",
      "payment_slips_insert",
      "payment_slips_select",
      "payment_slips_update",
    ]);

    const audit = await prisma.auditLog.create({
      data: {
        orgId,
        actorUserId: manager.id,
        action: "test.append_only",
        entityType: "test",
        entityId: randomBytes(8).toString("hex"),
        metadata: { run: RUN },
      },
    });
    await expect(
      prisma.auditLog.update({
        where: { id: audit.id },
        data: { action: "test.changed" },
      }),
    ).rejects.toThrow(/audit_log_is_append_only/);
    await expect(
      prisma.auditLog.delete({ where: { id: audit.id } }),
    ).rejects.toThrow(/audit_log_is_append_only/);

    await expect(
      prisma.payment.update({
        where: { id: bulkPaymentId },
        data: { amountSen: 1 },
      }),
    ).rejects.toThrow(/payment_immutable_fields/);

    const gatewayLease = await getLease(manager.token, gatewayLeaseId);
    const gatewayPayment = gatewayLease.payments.find(
      (payment) => payment.method === "gateway",
    );
    const gatewayInvoice = invoiceBy(gatewayLease.invoices, "rent", 1);
    expect(gatewayPayment).toBeDefined();
    await expect(
      prisma.paymentAllocation.create({
        data: {
          orgId,
          paymentId: gatewayPayment!.id,
          invoiceId: gatewayInvoice.id,
          amountSen: 1,
        },
      }),
    ).rejects.toThrow(/invoice_over_allocated/);
  });
});
