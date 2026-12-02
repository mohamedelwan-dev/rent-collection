export class BillingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillingError";
  }
}

export type InvoiceKind = "deposit" | "rent";

export type InvoiceStatus =
  | "void"
  | "paid"
  | "overdue"
  | "partially_paid"
  | "unpaid";

export interface GenerateScheduleInput {
  startDate: string;
  endDate: string;
  monthlyRentSen: number;
  depositSen?: number;
}

export interface ScheduledInvoice {
  kind: InvoiceKind;
  periodIndex: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  amountSen: number;
  isProrated: boolean;
}

export interface InvoiceStatusInput {
  totalSen: number;
  paidSen: number;
  dueDate: string;
  asOf: string;
  voided?: boolean;
}

const DAY_MS = 86_400_000;
const MAX_SAFE_AMOUNT_SEN = 1_000_000_000_000;

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function parseIsoDate(value: unknown, field: string): DateParts {
  if (typeof value !== "string") {
    throw new BillingError(`${field} must be an ISO date string (YYYY-MM-DD)`);
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new BillingError(`${field} must be a valid ISO date (YYYY-MM-DD)`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 1 || month < 1 || month > 12 || day < 1) {
    throw new BillingError(`${field} is not a real calendar date`);
  }

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth) {
    throw new BillingError(`${field} is not a real calendar date`);
  }

  return { year, month, day };
}

function toDayNumber(parts: DateParts): number {
  return Math.floor(
    Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS,
  );
}

function fromDayNumber(dayNumber: number): string {
  const date = new Date(dayNumber * DAY_MS);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isIsoDate(value: unknown): value is string {
  try {
    parseIsoDate(value, "date");
    return true;
  } catch {
    return false;
  }
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addDays(isoDate: string, days: number): string {
  if (!Number.isInteger(days)) {
    throw new BillingError("days must be an integer");
  }
  const parts = parseIsoDate(isoDate, "date");
  return fromDayNumber(toDayNumber(parts) + days);
}

/**
 * Adds calendar months while keeping the original day-of-month anchor.
 * A day that does not exist in the target month is clamped (31 Jan -> 28/29 Feb),
 * but the anchor day itself is never changed.
 */
export function addMonthsClamped(isoDate: string, months: number): string {
  if (!Number.isInteger(months)) {
    throw new BillingError("months must be an integer");
  }
  const parts = parseIsoDate(isoDate, "date");
  const monthIndex = parts.year * 12 + (parts.month - 1) + months;
  const year = Math.floor(monthIndex / 12);
  const month = (monthIndex % 12) + 1;
  const day = Math.min(parts.day, daysInMonth(year, month));
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(
    day,
  ).padStart(2, "0")}`;
}

/** Inclusive day count: 2026-01-01..2026-01-01 === 1. */
export function daysBetweenInclusive(startDate: string, endDate: string): number {
  const start = toDayNumber(parseIsoDate(startDate, "startDate"));
  const end = toDayNumber(parseIsoDate(endDate, "endDate"));
  return end - start + 1;
}

export function compareIsoDates(left: string, right: string): number {
  parseIsoDate(left, "left");
  parseIsoDate(right, "right");
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Current date in Malaysia (Asia/Kuala_Lumpur) as YYYY-MM-DD. */
export function malaysiaToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function assertSen(value: unknown, field: string, options: { positive?: boolean } = {}): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new BillingError(`${field} must be an integer number of sen`);
  }
  if (value < 0) {
    throw new BillingError(`${field} cannot be negative`);
  }
  if (options.positive && value === 0) {
    throw new BillingError(`${field} must be greater than zero`);
  }
  if (value > MAX_SAFE_AMOUNT_SEN) {
    throw new BillingError(`${field} is too large`);
  }
  return value;
}

/**
 * Half-up rounding for positive rational numbers using integer arithmetic only.
 */
function roundHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/**
 * Generates the deposit (optional) and monthly rent invoices for a lease.
 *
 * Periods are inclusive and anchored to the original lease start day. The final
 * period is prorated by billed days over the length of the full natural period.
 */
export function generateSchedule(input: GenerateScheduleInput): ScheduledInvoice[] {
  if (input === null || typeof input !== "object") {
    throw new BillingError("schedule input is required");
  }

  const startParts = parseIsoDate(input.startDate, "startDate");
  const endParts = parseIsoDate(input.endDate, "endDate");
  const monthlyRentSen = assertSen(input.monthlyRentSen, "monthlyRentSen", {
    positive: true,
  });
  const depositSen = assertSen(input.depositSen ?? 0, "depositSen");

  void startParts;
  void endParts;

  if (compareIsoDates(input.startDate, input.endDate) > 0) {
    throw new BillingError("endDate cannot be before startDate");
  }

  const invoices: ScheduledInvoice[] = [];

  if (depositSen > 0) {
    invoices.push({
      kind: "deposit",
      periodIndex: 0,
      periodStart: input.startDate,
      periodEnd: input.startDate,
      dueDate: input.startDate,
      amountSen: depositSen,
      isProrated: false,
    });
  }

  for (let periodIndex = 1; ; periodIndex += 1) {
    const periodStart =
      periodIndex === 1
        ? input.startDate
        : addMonthsClamped(input.startDate, periodIndex - 1);

    if (compareIsoDates(periodStart, input.endDate) > 0) {
      break;
    }

    const nextAnchor = addMonthsClamped(input.startDate, periodIndex);
    const naturalEnd = addDays(nextAnchor, -1);
    const periodEnd =
      compareIsoDates(naturalEnd, input.endDate) <= 0
        ? naturalEnd
        : input.endDate;

    const fullPeriodDays = daysBetweenInclusive(periodStart, naturalEnd);
    const billedDays = daysBetweenInclusive(periodStart, periodEnd);

    if (fullPeriodDays <= 0 || billedDays <= 0 || billedDays > fullPeriodDays) {
      throw new BillingError("unable to derive a valid billing period");
    }

    const isProrated = billedDays < fullPeriodDays;
    const amountSen = isProrated
      ? roundHalfUp(monthlyRentSen * billedDays, fullPeriodDays)
      : monthlyRentSen;

    invoices.push({
      kind: "rent",
      periodIndex,
      periodStart,
      periodEnd,
      dueDate: periodStart,
      amountSen,
      isProrated,
    });
  }

  return invoices;
}

/**
 * Status precedence: void > paid > overdue > partially_paid > unpaid.
 * An invoice becomes overdue the day after its due date.
 */
export function invoiceStatus(input: InvoiceStatusInput): InvoiceStatus {
  if (input === null || typeof input !== "object") {
    throw new BillingError("status input is required");
  }

  const totalSen = assertSen(input.totalSen, "totalSen");
  const paidSen = assertSen(input.paidSen, "paidSen");
  parseIsoDate(input.dueDate, "dueDate");
  parseIsoDate(input.asOf, "asOf");

  if (input.voided === true) {
    return "void";
  }
  if (paidSen >= totalSen) {
    return "paid";
  }
  if (compareIsoDates(input.asOf, input.dueDate) > 0) {
    return "overdue";
  }
  if (paidSen > 0) {
    return "partially_paid";
  }
  return "unpaid";
}

const RINGGIT_PATTERN = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;

/**
 * Parses a Malaysian Ringgit amount into integer sen without floating point.
 * Accepts an optional RM prefix and comma thousands separators.
 */
export function parseRinggitToSen(value: string): number {
  if (typeof value !== "string") {
    throw new BillingError("amount must be a string");
  }

  let normalized = value.trim();
  if (normalized === "") {
    throw new BillingError("amount is required");
  }

  if (/^rm/i.test(normalized)) {
    normalized = normalized.slice(2).trim();
  }

  if (!RINGGIT_PATTERN.test(normalized)) {
    throw new BillingError("amount must be a valid Ringgit value with at most 2 decimals");
  }

  const withoutCommas = normalized.replace(/,/g, "");
  const [ringgitPart, senPart = ""] = withoutCommas.split(".");
  const ringgit = Number(ringgitPart);
  const sen = Number(senPart.padEnd(2, "0"));
  const total = ringgit * 100 + sen;

  if (!Number.isSafeInteger(total)) {
    throw new BillingError("amount is too large");
  }

  return total;
}

export function formatSen(value: number): string {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new BillingError("sen value must be an integer");
  }
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}
