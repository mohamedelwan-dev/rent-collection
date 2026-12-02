import { describe, expect, it } from "vitest";
import {
  BillingError,
  formatSen,
  generateSchedule,
  invoiceStatus,
  parseRinggitToSen,
} from "./billing";

describe("parseRinggitToSen", () => {
  it.each([
    ["0", 0],
    ["0.00", 0],
    ["1", 100],
    ["1.5", 150],
    ["1.05", 105],
    ["1,234.56", 123456],
    ["RM 1,234.56", 123456],
    ["rm1234", 123400],
    ["  RM2,000.00  ", 200000],
    ["999999999.99", 99999999999],
  ])("parses %s to %i sen", (input, expected) => {
    expect(parseRinggitToSen(input)).toBe(expected);
  });

  it.each([
    "",
    " ",
    "RM",
    ".50",
    "1.",
    "1.234",
    "1,23.00",
    "12,34",
    "-1.00",
    "+1.00",
    "1e3",
    "abc",
    "1.2.3",
    "RM -5",
  ])("rejects malformed input %j", (input) => {
    expect(() => parseRinggitToSen(input)).toThrow(BillingError);
  });

  it("rejects non-string input", () => {
    expect(() => parseRinggitToSen(12 as unknown as string)).toThrow(BillingError);
  });

  it("round-trips through formatSen", () => {
    expect(formatSen(123456)).toBe("1234.56");
    expect(formatSen(5)).toBe("0.05");
    expect(formatSen(0)).toBe("0.00");
  });
});

describe("generateSchedule", () => {
  const july = {
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    monthlyRentSen: 150000,
  };

  it("creates a deposit invoice before twelve inclusive monthly invoices", () => {
    const schedule = generateSchedule({ ...july, depositSen: 300000 });

    expect(schedule).toHaveLength(13);
    expect(schedule[0]).toEqual({
      kind: "deposit",
      periodIndex: 0,
      periodStart: "2026-01-01",
      periodEnd: "2026-01-01",
      dueDate: "2026-01-01",
      amountSen: 300000,
      isProrated: false,
    });
    expect(schedule[1]).toMatchObject({
      kind: "rent",
      periodIndex: 1,
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      dueDate: "2026-01-01",
      amountSen: 150000,
      isProrated: false,
    });
    expect(schedule[12]).toMatchObject({
      kind: "rent",
      periodIndex: 12,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      amountSen: 150000,
    });
  });

  it("omits the deposit invoice when the deposit is zero", () => {
    const schedule = generateSchedule({ ...july, depositSen: 0 });
    expect(schedule).toHaveLength(12);
    expect(schedule.every((entry) => entry.kind === "rent")).toBe(true);
  });

  it("anchors every period to the original start day across month lengths", () => {
    const schedule = generateSchedule({
      startDate: "2026-01-31",
      endDate: "2026-04-30",
      monthlyRentSen: 100000,
    });

    expect(schedule.map((entry) => [entry.periodStart, entry.periodEnd])).toEqual([
      ["2026-01-31", "2026-02-27"],
      ["2026-02-28", "2026-03-30"],
      ["2026-03-31", "2026-04-29"],
      ["2026-04-30", "2026-04-30"],
    ]);
    expect(schedule.map((entry) => entry.periodIndex)).toEqual([1, 2, 3, 4]);
  });

  it("handles leap-year February anchoring", () => {
    const schedule = generateSchedule({
      startDate: "2028-01-31",
      endDate: "2028-03-30",
      monthlyRentSen: 100000,
    });

    expect(schedule.map((entry) => [entry.periodStart, entry.periodEnd])).toEqual([
      ["2028-01-31", "2028-02-28"],
      ["2028-02-29", "2028-03-30"],
    ]);
  });

  it("prorates only the final partial period using the full period day count", () => {
    const schedule = generateSchedule({
      startDate: "2026-01-01",
      endDate: "2026-03-15",
      monthlyRentSen: 100000,
      depositSen: 100000,
    });

    expect(schedule).toHaveLength(4);
    expect(schedule[3]).toMatchObject({
      kind: "rent",
      periodIndex: 3,
      periodStart: "2026-03-01",
      periodEnd: "2026-03-15",
      amountSen: 48387,
      isProrated: true,
    });
  });

  it("prorates a mid-month start and partial final period", () => {
    const schedule = generateSchedule({
      startDate: "2026-01-15",
      endDate: "2026-04-30",
      monthlyRentSen: 100000,
    });

    expect(schedule.map((entry) => [entry.periodStart, entry.periodEnd])).toEqual([
      ["2026-01-15", "2026-02-14"],
      ["2026-02-15", "2026-03-14"],
      ["2026-03-15", "2026-04-14"],
      ["2026-04-15", "2026-04-30"],
    ]);
    expect(schedule[3]).toMatchObject({ amountSen: 53333, isProrated: true });
  });

  it("prorates a single-day lease and never divides by zero", () => {
    const schedule = generateSchedule({
      startDate: "2026-01-01",
      endDate: "2026-01-01",
      monthlyRentSen: 3100,
    });

    expect(schedule).toHaveLength(1);
    expect(schedule[0].amountSen).toBe(100);
    expect(schedule[0].isProrated).toBe(true);
  });

  it("rounds half up for the final partial period", () => {
    const schedule = generateSchedule({
      startDate: "2026-01-01",
      endDate: "2026-01-16",
      monthlyRentSen: 31,
    });

    expect(schedule[0]).toMatchObject({
      periodStart: "2026-01-01",
      periodEnd: "2026-01-16",
      amountSen: 16,
      isProrated: true,
    });
  });

  it("does not prorate when the lease ends on a natural period boundary", () => {
    const schedule = generateSchedule({
      startDate: "2026-01-15",
      endDate: "2026-04-14",
      monthlyRentSen: 100000,
    });

    expect(schedule).toHaveLength(3);
    expect(schedule.every((entry) => entry.isProrated === false)).toBe(true);
    expect(schedule.map((entry) => entry.amountSen)).toEqual([100000, 100000, 100000]);
  });

  it.each([
    [{ startDate: "2026-02-30", endDate: "2026-12-31", monthlyRentSen: 100 }],
    [{ startDate: "2026-01-01", endDate: "2027-02-29", monthlyRentSen: 100 }],
    [{ startDate: "2026-12-31", endDate: "2026-01-01", monthlyRentSen: 100 }],
    [{ startDate: "2026-01-01", endDate: "2026-12-31", monthlyRentSen: 0 }],
    [{ startDate: "2026-01-01", endDate: "2026-12-31", monthlyRentSen: -1 }],
    [{ startDate: "2026-01-01", endDate: "2026-12-31", monthlyRentSen: 10.5 }],
    [{ startDate: "2026-01-01", endDate: "2026-12-31", monthlyRentSen: 100, depositSen: -1 }],
    [{ startDate: "2026-1-1", endDate: "2026-12-31", monthlyRentSen: 100 }],
  ])("rejects invalid schedule input %#", (input) => {
    expect(() => generateSchedule(input as never)).toThrow(BillingError);
  });
});

describe("invoiceStatus", () => {
  const base = {
    totalSen: 100000,
    paidSen: 0,
    dueDate: "2026-03-01",
    asOf: "2026-03-01",
  };

  it("uses void as the highest precedence", () => {
    expect(invoiceStatus({ ...base, paidSen: 100000, voided: true })).toBe("void");
  });

  it("is paid when allocations cover the total", () => {
    expect(invoiceStatus({ ...base, paidSen: 100000 })).toBe("paid");
    expect(invoiceStatus({ ...base, paidSen: 120000 })).toBe("paid");
  });

  it("is overdue after the due date even when partially paid", () => {
    expect(invoiceStatus({ ...base, paidSen: 1, asOf: "2026-03-02" })).toBe("overdue");
  });

  it("is not overdue on the due date", () => {
    expect(invoiceStatus({ ...base, asOf: "2026-03-01" })).toBe("unpaid");
  });

  it("is partially paid before the due date", () => {
    expect(invoiceStatus({ ...base, paidSen: 50000 })).toBe("partially_paid");
  });

  it("is unpaid with no allocations", () => {
    expect(invoiceStatus(base)).toBe("unpaid");
  });

  it("treats a zero-total invoice as paid unless voided", () => {
    expect(invoiceStatus({ ...base, totalSen: 0 })).toBe("paid");
  });

  it("rejects invalid amounts and dates", () => {
    expect(() => invoiceStatus({ ...base, totalSen: -1 })).toThrow(BillingError);
    expect(() => invoiceStatus({ ...base, paidSen: -1 })).toThrow(BillingError);
    expect(() => invoiceStatus({ ...base, totalSen: 1.5 })).toThrow(BillingError);
    expect(() => invoiceStatus({ ...base, asOf: "2026-02-30" })).toThrow(BillingError);
    expect(() => invoiceStatus({ ...base, dueDate: "nope" })).toThrow(BillingError);
  });
});
