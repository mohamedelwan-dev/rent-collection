import { addMonthsClamped } from "@/lib/billing";
import { resolveStaffOrgId, type AuthContext } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { apiErrors } from "@/lib/http";

export interface CollectionsMonth {
  month: string;
  totalSen: number;
  paymentCount: number;
}

export interface CollectionsReport {
  organizationId: string;
  from: string;
  to: string;
  currency: "MYR";
  totalSen: number;
  paymentCount: number;
  months: CollectionsMonth[];
}

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let cursor = `${from}-01`;
  const end = `${to}-01`;

  while (cursor <= end) {
    months.push(cursor.slice(0, 7));
    if (months.length > 120) {
      throw apiErrors.badRequest("Report range cannot exceed 120 months");
    }
    cursor = addMonthsClamped(cursor, 1);
  }

  return months;
}

function toSafeNumber(value: bigint | number): number {
  const number = typeof value === "bigint" ? Number(value) : value;
  if (!Number.isSafeInteger(number)) {
    throw apiErrors.unprocessable("Report total exceeds the supported range");
  }
  return number;
}

export async function getCollectionsReport(
  ctx: AuthContext,
  from: string,
  to: string,
  requestedOrgId?: string,
): Promise<CollectionsReport> {
  if (from > to) {
    throw apiErrors.badRequest("`from` must be on or before `to`");
  }

  const orgId = resolveStaffOrgId(ctx, requestedOrgId);
  const months = monthsBetween(from, to);
  const fromDate = `${from}-01`;
  const toExclusive = addMonthsClamped(`${to}-01`, 1);

  const rows = await getPrisma().$queryRaw<
    Array<{ month: string; total_sen: bigint; payment_count: number }>
  >`
    select
      to_char(
        date_trunc('month', (approved_at at time zone 'Asia/Kuala_Lumpur')),
        'YYYY-MM'
      ) as month,
      coalesce(sum(amount_sen), 0)::bigint as total_sen,
      count(*)::int as payment_count
    from public.payments
    where org_id = ${orgId}::uuid
      and status = 'approved'
      and approved_at is not null
      and (approved_at at time zone 'Asia/Kuala_Lumpur') >= ${fromDate}::date
      and (approved_at at time zone 'Asia/Kuala_Lumpur') < ${toExclusive}::date
    group by 1
    order by 1
  `;

  const byMonth = new Map(
    rows.map((row) => [
      row.month,
      {
        month: row.month,
        totalSen: toSafeNumber(row.total_sen),
        paymentCount: row.payment_count,
      },
    ]),
  );

  const reportMonths = months.map(
    (month) =>
      byMonth.get(month) ?? { month, totalSen: 0, paymentCount: 0 },
  );

  return {
    organizationId: orgId,
    from,
    to,
    currency: "MYR",
    totalSen: reportMonths.reduce((sum, month) => sum + month.totalSen, 0),
    paymentCount: reportMonths.reduce(
      (sum, month) => sum + month.paymentCount,
      0,
    ),
    months: reportMonths,
  };
}
