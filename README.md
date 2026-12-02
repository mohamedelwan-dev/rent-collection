# Rent Collection API

Multi-tenant rent collection backend built with Next.js route handlers, PostgreSQL, Prisma, and Supabase Auth/Storage. The repository intentionally focuses on the assessment domain: leases, invoices, manual payments, gateway payments, collections reporting, and tenant-safe access control.

There is no dashboard UI; the home page is the Next.js starter page. Every domain operation is exposed under `/api`.

## Stack

- Next.js `16.4.3` App Router, route handlers only
- React `19.3`, TypeScript `5`, ESLint `9`
- Prisma `7.10` with `@prisma/adapter-pg`
- PostgreSQL via local Supabase
- Supabase Auth (JWT) and private Storage
- Zod `4` validation
- Vitest `5` (unit + integration)

## Quick start

Requirements: Node 24+, Docker, and the Supabase CLI.

```bash
npm install
npx supabase start
npx supabase migration up --local
npx prisma generate
npm run seed
npm run dev
```

Create `.env` from `.env.example` and fill in the values printed by `npx supabase status`:

```dotenv
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:54321"
NEXT_PUBLIC_SUPABASE_ANON_KEY="<local publishable/anon key>"
SUPABASE_SERVICE_ROLE_KEY="<local secret/service-role key>"
GATEWAY_WEBHOOK_SECRET="<at least 16 characters>"
GATEWAY_BILL_TTL_MINUTES="1440"
```

`SUPABASE_SERVICE_ROLE_KEY` is server-only. It is used by the seed script and must never be exposed to browser code.

### Seed accounts (local only)

| Email | Password | Role | Organization |
| --- | --- | --- | --- |
| `manager@ezy.test` | `Manager123!` | manager | Ezy Living |
| `staff@ezy.test` | `Staff123!` | staff | Ezy Living |
| `tenant@ezy.test` | `Tenant123!` | tenant | Ezy Living |
| `manager@harbour.test` | `Manager123!` | manager | Harbour Homes |
| `tenant@harbour.test` | `Tenant123!` | tenant | Harbour Homes |

The seed is idempotent. It creates two organizations, units, leases, generated invoices, approved/pending payments, allocations, and one pending gateway bill.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start Next.js |
| `npm run build` | Production build |
| `npm run start` | Start the production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | All Vitest tests |
| `npm run test:watch` | Vitest watch mode |
| `npm run seed` | Idempotent local seed |
| `npm run db:generate` | Prisma client generation |
| `npm run db:migrate` | Apply Supabase migrations locally |

## API

All endpoints except the gateway webhook require a Supabase session, supplied either as `Authorization: Bearer <access_token>` or as the SSR auth cookie. Errors use a stable envelope:

```json
{ "error": { "code": "forbidden", "message": "Manager role required", "details": {} } }
```

Successful responses use `{ "data": ... }`.

| Method | Path | Minimum role | Description |
| --- | --- | --- | --- |
| `POST` | `/api/leases` | manager | Create a lease and generate its invoice schedule |
| `GET` | `/api/leases/:leaseId` | staff / tenant owner | Lease, invoices, payments, allocations |
| `POST` | `/api/leases/:leaseId/payments` | staff / tenant owner | Record a payment; managers auto-approve |
| `POST` | `/api/leases/:leaseId/gateway-bills` | staff | Create or reuse a pending gateway bill for a due invoice |
| `POST` | `/api/payments/:paymentId/approve` | manager | Approve a pending payment and allocate it |
| `POST` | `/api/payments/:paymentId/reject` | manager | Reject a pending payment |
| `POST` | `/api/payments/:paymentId/void` | manager | Void a pending or approved payment and reverse allocations |
| `GET` | `/api/reports/collections` | staff | Monthly approved collections, `from`/`to` as `YYYY-MM` |
| `POST` | `/api/webhooks/gateway` | HMAC signature | Idempotent gateway settlement |

### Examples

Create a lease:

```bash
curl -X POST http://localhost:3000/api/leases \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "unitId": "00000000-0000-4000-8000-000000000001",
    "tenantId": "00000000-0000-4000-8000-000000000002",
    "startDate": "2026-01-01",
    "endDate": "2026-12-31",
    "depositSen": 300000
  }'
```

Record a manager payment:

```bash
curl -X POST http://localhost:3000/api/leases/$LEASE_ID/payments \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "amountSen": 450000, "method": "bank_transfer", "reference": "January" }'
```

Collections report:

```bash
curl "http://localhost:3000/api/reports/collections?from=2026-01&to=2026-03" \
  -H "Authorization: Bearer $TOKEN"
```

Gateway webhook:

```bash
BODY='{"eventId":"evt_1","billRef":"bill_...","amountSen":90000,"status":"paid","paidAt":"2026-10-25T02:00:00.000Z"}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$GATEWAY_WEBHOOK_SECRET" -hex | sed 's/^.* //')
curl -X POST http://localhost:3000/api/webhooks/gateway \
  -H "Content-Type: application/json" \
  -H "X-Gateway-Signature: sha256=$SIG" \
  --data "$BODY"
```

## Billing rules

All money is stored and returned as integer **sen**. Floating point is never used.

- A deposit invoice is generated only when `depositSen > 0`. It is due on the lease start date and has `kind = "deposit"`, `periodIndex = 0`.
- Rent periods start on the lease start date and advance by calendar month, clamped to the last valid day (for example, Jan 31 -> Feb 28). Periods are inclusive and end the day before the next period starts.
- The final rent period is prorated when the lease ends mid-period:
  `round-half-up(monthlyRentSen * billedDays / fullNaturalPeriodDays)`.
- Invoice `dueDate` equals its `periodStart`.
- Invoice status precedence is `void > paid > overdue > partially_paid > unpaid`. An invoice becomes overdue the day after its due date in `Asia/Kuala_Lumpur`.
- Payments are allocated to the oldest due invoices first; the deposit is ordered before rent when due dates are equal.
- Managers may record cash/transfer payments that are approved immediately. Staff and tenant submissions start as `pending`.
- Tenants may only submit `bank_transfer` payments with a slip path scoped to `{orgId}/{leaseId}/...`.
- Approving or voiding payments is serialized with row locks; concurrent approvals cannot over-allocate an invoice.
- A voided approved payment removes its allocations and restores the invoices' outstanding balances.

## Database and security

Migrations live in `supabase/migrations`:

1. `20261025000001_init.sql` - tables, composite organization-scoped foreign keys, indexes, updated-at triggers, allocation guard, payment/gateway transition guards, append-only audit trigger.
2. `20261025000002_rls_storage.sql` - RLS policies, read-only Data API grants, private `payment-slips` bucket, storage policies.
3. `20261025000003_storage_path_policy.sql` - storage insert path depth fix.
4. `20261025000004_tenant_email_constraint.sql` - plain `(org_id, email)` uniqueness plus case-insensitive lower-email index.

Security model:

- The application server uses Prisma as the database owner and performs authorization with trusted membership/lease records. This is why RLS is not the only boundary.
- Supabase Data API roles have **SELECT only**; there are no direct inserts, updates, or deletes for financial tables. All mutations go through server routes.
- RLS limits authenticated reads by organization membership, staff role, or tenant ownership.
- Cross-organization and cross-tenant resources return `404` rather than leaking existence.
- The `payment-slips` bucket is private and paths must start with an organization UUID.
- Audit rows cannot be updated or deleted, even by the database owner.
- Gateway webhooks require an HMAC-SHA256 signature over the exact raw body, verified with `timingSafeEqual`.
- Gateway settlement is idempotent: a paid bill returns `duplicate: true`, and a reused provider event is rejected.

## Testing

```bash
npx supabase start
npx supabase migration up --local
npm test
```

Coverage:

- `src/lib/billing.test.ts` - 51 unit tests for schedule generation, proration, DST-independent dates, rounding, parsing, and status precedence.
- `tests/integration.test.ts` - 6 integration suites against the local Supabase stack. They create isolated users/organizations, exercise HTTP handlers, concurrent approvals, HMAC webhooks, RLS/Data API, storage policy presence, and append-only audit guards. Test data is removed in `afterAll`.

The integration tests use the bearer-token auth path. They require the local Supabase services and a `.env` file.

Verification performed in this workspace:

```text
npm run lint       -> passed
npm run typecheck  -> passed
npm test           -> 57 passed
npm run build      -> passed
npm run seed       -> idempotent (ran twice)
```

## Repository layout

```text
prisma/                 Prisma schema, config, seed
src/app/api/            Route handlers
src/lib/                Billing, auth, services, validation, errors
src/generated/prisma/   Generated Prisma client (do not edit)
supabase/migrations/    SQL schema, RLS, triggers, storage policies
tests/                  Integration tests and setup
```

## Assumptions and limitations

The original assessment brief and buggy pull request were not present in the repository. The implementation documents its assumptions in [`DECISIONS.md`](./DECISIONS.md) and its self-review in [`REVIEW.md`](./REVIEW.md).

Known limitations:

- No browser UI, upload endpoint, or PDF receipt generation.
- No pagination on lease detail or reports.
- Report ranges are capped at 120 months.
- The gateway provider is simulated; `provider` is stored as `simulated`.
- No rate limiting or CSRF token layer; this is an API-focused local assessment.
- Only MYR is supported.

AI usage notes are in [`ai-logs/`](./ai-logs/).
