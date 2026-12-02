export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function getSupabaseUrl(): string {
  return requireEnv("NEXT_PUBLIC_SUPABASE_URL");
}

export function getSupabaseAnonKey(): string {
  return requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
}

export function getDatabaseUrl(): string {
  return requireEnv("DATABASE_URL");
}

export function getGatewayWebhookSecret(): string {
  const secret = requireEnv("GATEWAY_WEBHOOK_SECRET");
  if (secret.length < 16) {
    throw new Error("GATEWAY_WEBHOOK_SECRET must be at least 16 characters");
  }
  return secret;
}

export function getGatewayBillTtlMinutes(): number {
  const raw = process.env.GATEWAY_BILL_TTL_MINUTES ?? "1440";
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0 || value > 60 * 24 * 30) {
    throw new Error("GATEWAY_BILL_TTL_MINUTES must be a positive integer");
  }
  return value;
}
