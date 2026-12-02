import type { Lease, Payment, Tenant } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { apiErrors } from "@/lib/http";
import {
  createBearerSupabaseClient,
  createCookieSupabaseClient,
} from "@/lib/supabase/server";

export type Role = "manager" | "staff" | "tenant";

export interface Membership {
  orgId: string;
  role: Role;
}

export interface AuthUser {
  id: string;
  email: string | null;
}

export interface AuthContext extends AuthUser {
  memberships: Membership[];
}

function isRole(value: string): value is Role {
  return value === "manager" || value === "staff" || value === "tenant";
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

/**
 * Verifies the caller using either a Supabase bearer access token or the SSR
 * cookie session. getUser() performs server-side verification; getSession() is
 * deliberately never trusted here.
 */
export async function getAuthUser(request: Request): Promise<AuthUser> {
  const authorization = request.headers.get("authorization");

  if (authorization !== null) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (!match) {
      throw apiErrors.unauthorized("Malformed Authorization header");
    }

    const supabase = createBearerSupabaseClient(match[1]);
    const { data, error } = await supabase.auth.getUser(match[1]);
    if (error || !data.user) {
      throw apiErrors.unauthorized("Invalid or expired access token");
    }
    return { id: data.user.id, email: data.user.email ?? null };
  }

  if (!request.headers.get("cookie")) {
    throw apiErrors.unauthorized();
  }

  const supabase = await createCookieSupabaseClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw apiErrors.unauthorized();
  }
  return { id: data.user.id, email: data.user.email ?? null };
}

export async function getAuthContext(request: Request): Promise<AuthContext> {
  const user = await getAuthUser(request);
  const rows = await getPrisma().membership.findMany({
    where: { userId: user.id },
    select: { orgId: true, role: true },
    orderBy: { createdAt: "asc" },
  });

  return {
    ...user,
    memberships: rows
      .filter((row) => isRole(row.role))
      .map((row) => ({ orgId: row.orgId, role: row.role as Role })),
  };
}

export function membershipFor(ctx: AuthContext, orgId: string): Membership | undefined {
  return ctx.memberships.find((membership) => membership.orgId === orgId);
}

export function requireOrgStaff(ctx: AuthContext, orgId: string): Membership {
  const membership = membershipFor(ctx, orgId);
  if (!membership) {
    throw apiErrors.notFound("Organization not found");
  }
  if (membership.role !== "manager" && membership.role !== "staff") {
    throw apiErrors.forbidden("Staff or manager role required");
  }
  return membership;
}

export function requireOrgManager(ctx: AuthContext, orgId: string): Membership {
  const membership = membershipFor(ctx, orgId);
  if (!membership) {
    throw apiErrors.notFound("Organization not found");
  }
  if (membership.role !== "manager") {
    throw apiErrors.forbidden("Manager role required");
  }
  return membership;
}

export function resolveStaffOrgId(ctx: AuthContext, requestedOrgId?: string): string {
  if (requestedOrgId !== undefined) {
    if (!isUuid(requestedOrgId)) {
      throw apiErrors.badRequest("organizationId must be a UUID");
    }
    const membership = membershipFor(ctx, requestedOrgId);
    if (!membership) {
      throw apiErrors.notFound("Organization not found");
    }
    if (membership.role === "tenant") {
      throw apiErrors.forbidden("Staff or manager role required");
    }
    return requestedOrgId;
  }

  const staffMembership = ctx.memberships.find(
    (membership) => membership.role === "manager" || membership.role === "staff",
  );
  if (!staffMembership) {
    throw apiErrors.forbidden("Staff or manager role required");
  }
  return staffMembership.orgId;
}

export type LeaseWithTenant = Lease & { tenant: Tenant };

export interface LeaseAccess {
  lease: LeaseWithTenant;
  role: Role;
  isTenantOwner: boolean;
}

/**
 * Returns 404 for leases outside the caller's organizations or tenancy.
 * An authenticated caller with insufficient role on an accessible lease is
 * rejected later with 403 by requireManagerForLease().
 */
export async function requireLeaseAccess(
  ctx: AuthContext,
  leaseId: string,
): Promise<LeaseAccess> {
  if (!isUuid(leaseId)) {
    throw apiErrors.notFound("Lease not found");
  }

  const lease = await getPrisma().lease.findUnique({
    where: { id: leaseId },
    include: { tenant: true },
  });

  if (!lease) {
    throw apiErrors.notFound("Lease not found");
  }

  const membership = membershipFor(ctx, lease.orgId);
  if (!membership) {
    throw apiErrors.notFound("Lease not found");
  }

  if (membership.role === "manager" || membership.role === "staff") {
    return { lease, role: membership.role, isTenantOwner: false };
  }

  if (lease.tenant.userId === ctx.id) {
    return { lease, role: "tenant", isTenantOwner: true };
  }

  throw apiErrors.notFound("Lease not found");
}

export function requireManagerForLease(access: LeaseAccess): void {
  if (access.role !== "manager") {
    throw apiErrors.forbidden("Manager role required");
  }
}

export type PaymentWithLease = Payment & { lease: LeaseWithTenant };

export interface PaymentAccess {
  payment: PaymentWithLease;
  role: Role;
  isTenantOwner: boolean;
}

export async function requirePaymentAccess(
  ctx: AuthContext,
  paymentId: string,
): Promise<PaymentAccess> {
  if (!isUuid(paymentId)) {
    throw apiErrors.notFound("Payment not found");
  }

  const payment = await getPrisma().payment.findUnique({
    where: { id: paymentId },
    include: { lease: { include: { tenant: true } } },
  });

  if (!payment) {
    throw apiErrors.notFound("Payment not found");
  }

  const membership = membershipFor(ctx, payment.orgId);
  if (!membership) {
    throw apiErrors.notFound("Payment not found");
  }

  if (membership.role === "manager" || membership.role === "staff") {
    return { payment, role: membership.role, isTenantOwner: false };
  }

  if (payment.lease.tenant.userId === ctx.id) {
    return { payment, role: "tenant", isTenantOwner: true };
  }

  throw apiErrors.notFound("Payment not found");
}

export function requireManagerForPayment(access: PaymentAccess): void {
  if (access.role !== "manager") {
    throw apiErrors.forbidden("Manager role required");
  }
}
