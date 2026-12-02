# Decisions

The assessment brief and the referenced buggy pull request were not available in this workspace. These decisions therefore combine the explicit requirements in the task prompt with documented assumptions. Each decision states what was chosen, why, and what would change if the missing brief says otherwise.

## D1. API-first Next.js implementation

**Decision:** Implement the domain as Next.js App Router route handlers under `src/app/api`, with pure billing logic and service modules in `src/lib`. Keep the scaffolded page as a placeholder.

**Why:** The requested deliverables are API behaviors, authorization, billing, and data integrity. A UI was not requested. Keeping HTTP, domain logic, and SQL separate makes each layer independently testable.

**Trade-off:** The app is not usable through a browser UI. A UI can consume the same JSON endpoints later.

## D2. Money is integer sen everywhere

**Decision:** Store `amount_sen`, `paid_sen`, totals, and allocations as PostgreSQL integers and TypeScript numbers constrained to safe integers. Parse user input with strict decimal parsing; never use floating point arithmetic for money.

**Why:** Eliminates rounding drift and makes allocation invariants exact. `parseRinggitToSen` accepts strings such as `"RM1,234.50"` and rejects more than two decimal places instead of silently rounding.

**Trade-off:** API clients must submit sen rather than ringgit. The contract is explicit and testable.

## D3. Deposit and rent schedule semantics

**Decision:**

- A deposit invoice exists only when `depositSen > 0`.
- The deposit is due on the lease start date with `periodIndex = 0`.
- Rent periods are calendar-month periods anchored to the start day, clamped for short months.
- Period ranges are inclusive; `dueDate` equals `periodStart`.
- The final partial period is prorated by billed days over the full natural period, rounded half-up.
- Overdue begins the day after the due date in `Asia/Kuala_Lumpur`.
- Status precedence is `void > paid > overdue > partially_paid > unpaid`.

**Why:** This is deterministic, explainable to tenants, and avoids timezone/date arithmetic bugs. The date helpers operate on `YYYY-MM-DD` values and never rely on the host timezone.

**Assumption:** If the brief expects the deposit to be a liability/refund rather than an invoice, or expects mid-month leases to be prorated from day one, D3 must be revisited.

## D4. Allocation order and concurrency

**Decision:** Allocate payments to invoices ordered by `dueDate`, then deposit before rent, then `periodIndex`. Lock the payment row and all lease invoices with `SELECT ... FOR UPDATE` inside a `READ COMMITTED` transaction. Let a database trigger enforce that allocations never exceed the invoice amount or the payment amount.

**Why:** Prevents two concurrent approvals from spending the same outstanding balance twice. The trigger is the final invariant even if application code is bypassed.

**Trade-off:** Lease-level locking serializes payment approvals for one lease. That is acceptable for rent collection and far safer than optimistic allocation.

## D5. Authentication, authorization, and Data API exposure

**Decision:**

- Authenticate with Supabase `getUser()` using a bearer token or SSR cookie. Never trust `getSession()`.
- Authorize with organization memberships: `manager`, `staff`, `tenant`.
- Return `404` for resources outside the caller's organization or tenancy; return `403` only when the caller can see the resource but lacks the role.
- Use Prisma as the database owner for server writes.
- Give Supabase Data API roles SELECT-only access and enforce RLS for reads.
- Keep the `payment-slips` bucket private and scope object paths to `{orgId}/{leaseId}/...`.

**Why:** The server needs transactional multi-table writes that are awkward through PostgREST, while browser clients should never write financial tables directly. RLS still protects accidental direct reads.

**Trade-off:** Prisma bypasses RLS, so authorization must be correct in every service. This is enforced by shared `require*` helpers and covered by integration tests. Direct database access is trusted infrastructure, not an untrusted client path.

## D6. Gateway webhook contract

**Decision:** Accept `POST /api/webhooks/gateway` with an HMAC-SHA256 signature over the exact raw request body in `X-Gateway-Signature` (with or without a `sha256=` prefix). Require `eventId`, `billRef`, `amountSen`, `status: "paid"`, and `paidAt`. Lock the bill row, reject amount mismatches, return idempotently for already-paid bills, reject reused events and expired bills, then create an approved gateway payment and allocation atomically.

**Why:** Signature verification must happen before JSON parsing; comparing the raw body prevents canonicalization attacks. Row locking plus the unique `provider_event_id` constraint prevents double settlement.

**Assumption:** The brief's provider payload and header names were unavailable. Only the fields above are required; additional fields are rejected because the schema is strict. If the real provider sends extra fields, the schema should allow or strip them.

## D7. Error envelope and validation

**Decision:** Use Zod strict schemas and return `{ error: { code, message, details? } }`. Map validation to `400`, unauthenticated to `401`, forbidden to `403`, hidden/missing resources to `404`, invalid state transitions to `409`, and business-rule failures to `422`. Do not expose database internals or stack traces to clients.

**Why:** Stable machine-readable errors make the API testable and safe. Strict schemas reject attempts to set `status`, `paidSen`, or other server-owned fields.

**Implementation note:** `runApi` calls Next.js `unstable_rethrow` before converting errors. This is required so framework control-flow errors (including prerender bailouts from `request.headers`) are not swallowed and converted to `500`.

## D8. Seed and test isolation

**Decision:** The seed creates auth users through the Supabase Admin API, then creates organizations, memberships, units, tenants, leases, invoices, payments, allocations, and audit entries through Prisma. It is idempotent and safe to rerun. Integration tests create their own organizations/users and delete them afterward using a privileged cleanup transaction.

**Why:** The Admin API is the supported way to create confirmed local users. Idempotency avoids duplicate financial data during demos. Isolated test data makes assertions deterministic and avoids mutating seeded demo records.

**Trade-off:** Integration cleanup temporarily disables user triggers with `session_replication_role = replica` so the append-only audit table and cascading foreign keys can be cleaned up. This is test-only and not part of application behavior.

## Open questions caused by the missing brief

1. Is the deposit refundable, and should it be represented as a liability rather than an invoice?
2. Should the first partial month be prorated from the lease start date, or is proration only for the final period?
3. Are partial payments allowed for tenants, and is a manager approval always required?
4. What is the real gateway payload and signature header contract?
5. Should staff be allowed to void payments, or only managers?
6. Are there required UI screens beyond the API?

The current behavior is documented and tested; these answers would require targeted changes rather than a redesign.
