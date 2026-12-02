export function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function isoDateTime(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

export function toUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}
