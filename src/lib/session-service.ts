import type { AuthContext } from "@/lib/auth";
import { getPrisma } from "@/lib/db";

export interface SessionMembership {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: "manager" | "staff" | "tenant";
}

export interface SessionSummary {
  user: {
    id: string;
    email: string | null;
    name: string;
  };
  memberships: SessionMembership[];
}

function fallbackName(email: string | null): string {
  if (!email) {
    return "Account";
  }
  return email
    .split("@")[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function getSessionSummary(ctx: AuthContext): Promise<SessionSummary> {
  const orgIds = ctx.memberships.map((membership) => membership.orgId);
  const organizations =
    orgIds.length === 0
      ? []
      : await getPrisma().organization.findMany({
          where: { id: { in: orgIds } },
          select: { id: true, name: true, slug: true },
        });

  const orgById = new Map(organizations.map((org) => [org.id, org]));

  const firstName = await getPrisma().tenant.findFirst({
    where: { userId: ctx.id },
    select: { fullName: true },
    orderBy: { createdAt: "asc" },
  });

  return {
    user: {
      id: ctx.id,
      email: ctx.email,
      name: firstName?.fullName ?? fallbackName(ctx.email),
    },
    memberships: ctx.memberships.flatMap((membership) => {
      const org = orgById.get(membership.orgId);
      if (!org) {
        return [];
      }
      return [
        {
          organizationId: org.id,
          organizationName: org.name,
          organizationSlug: org.slug,
          role: membership.role,
        },
      ];
    }),
  };
}
