import type { Prisma } from "@/generated/prisma/client";

interface AuditInput {
  orgId: string | null;
  actorUserId: string | null;
  actorType?: "user" | "system" | "gateway";
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

type AuditWriter = Pick<Prisma.TransactionClient, "auditLog">;

export async function writeAudit(db: AuditWriter, input: AuditInput): Promise<void> {
  await db.auditLog.create({
    data: {
      orgId: input.orgId,
      actorUserId: input.actorUserId,
      actorType: input.actorType ?? "user",
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      metadata: input.metadata ?? {},
    },
  });
}
