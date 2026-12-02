const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const money = new Intl.NumberFormat("en-MY", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatMoney(sen: number): string {
  return `RM ${money.format(sen / 100)}`;
}

export function formatCompactMoney(sen: number): string {
  const ringgit = sen / 100;
  if (Math.abs(ringgit) >= 1_000_000) {
    return `RM ${(ringgit / 1_000_000).toFixed(2)}m`;
  }
  if (Math.abs(ringgit) >= 10_000) {
    return `RM ${(ringgit / 1_000).toFixed(1)}k`;
  }
  return formatMoney(sen);
}

export function formatIsoDate(value: string | null | undefined): string {
  if (!value) {
    return "—";
  }
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) {
    return "—";
  }
  return `${day} ${MONTHS_SHORT[month - 1]} ${year}`;
}

export function formatMonth(value: string): string {
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) {
    return value;
  }
  return `${MONTHS_SHORT[month - 1]} ${year}`;
}

export function formatMonthLong(value: string): string {
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) {
    return value;
  }
  return `${MONTHS_LONG[month - 1]} ${year}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return "—";
  }
  return new Intl.DateTimeFormat("en-MY", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date(value));
}

export function formatToday(): string {
  return new Intl.DateTimeFormat("en-MY", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date());
}

export function currentMonth(): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  })
    .format(new Date())
    .slice(0, 7);
}

export function currentIsoDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date());
}

export function addMonths(month: string, count: number): string {
  const [year, m] = month.split("-").map(Number);
  const index = year * 12 + (m - 1) + count;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}`;
}

export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "?"
  );
}

export function roleLabel(role: string): string {
  if (role === "manager") return "Manager";
  if (role === "staff") return "Staff";
  if (role === "tenant") return "Resident";
  return role;
}

export function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    active: "Active",
    ended: "Ended",
    paid: "Paid",
    overdue: "Overdue",
    partially_paid: "Part paid",
    unpaid: "Unpaid",
    void: "Void",
    pending: "Pending",
    approved: "Approved",
    rejected: "Rejected",
    rent: "Rent",
    deposit: "Deposit",
    cash: "Cash",
    bank_transfer: "Bank transfer",
  };
  return labels[status] ?? status;
}
