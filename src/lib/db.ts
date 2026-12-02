import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getDatabaseUrl } from "@/lib/env";

const globalForPrisma = globalThis as unknown as {
  __rentPrisma?: PrismaClient;
};

export function getPrisma(): PrismaClient {
  if (!globalForPrisma.__rentPrisma) {
    const adapter = new PrismaPg({ connectionString: getDatabaseUrl() });
    globalForPrisma.__rentPrisma = new PrismaClient({ adapter });
  }
  return globalForPrisma.__rentPrisma;
}

export type DbClient = ReturnType<typeof getPrisma>;
