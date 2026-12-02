# Self-review

Date: 2026-10-25

Scope reviewed: billing, auth/authorization, lease/payment/gateway services, SQL schema and triggers, RLS/storage policies, seed, tests, and build behavior.

## Verdict

The implementation is internally consistent and verified locally. No critical or high-severity defect was found in the implemented scope. The largest residual risk is requirement mismatch: the assessment brief and buggy PR were not available, so billing and webhook semantics are documented assumptions rather than confirmed requirements.

## Verification evidence

| Check | Command | Result |
| --- | --- | --- |
| Lint | `npm run lint` | Passed, no output |
| Types | `npm run typecheck` | Passed |
| Unit tests | `npx vitest run src/lib/billing.test.ts` | 51 passed |
| All tests | `npm test` | 57 passed |
| Production build | `npm run build` | Passed |
| Seed idempotency | `npm run seed` twice | Passed both times |
| HTTP smoke test | `next start` + seeded manager | Unauthenticated report `401`; authenticated report `200` |
| Migration lint | `npx supabase db lint --local --level warning` | No schema errors found |

Integration tests create and remove isolated organizations/users, so they do not depend on seed data.

## Findings

### Medium: Cookie-session auth path is implemented but not integration-tested

`getAuthUser` supports both bearer tokens and SSR cookies (`src/lib/auth.ts`). The integration suite only exercises bearer tokens because calling `cookies()` outside a real Next.js request context is awkward in Vitest. The no-cookie path was changed to return `401` without instantiating the cookie client, which is covered indirectly.

**Recommendation:** Add a Playwright or server-level test that signs in through the SSR helper and calls a protected route with cookies. The bearer path and authorization rules are already covered.

### Medium: Default report organization can be ambiguous for multi-organization staff

When `organizationId` is omitted, `resolveStaffOrgId` selects the first staff membership by membership creation time (`src/lib/auth.ts`). A manager who belongs to multiple organizations can receive an unexpected default.

**Recommendation:** Require `organizationId` when a user has more than one staff membership, or expose an explicit organization selector in any future UI. Current behavior is deterministic and documented.

### Medium: Gateway webhook schema is strict about provider payload shape

Only `eventId`, `billRef`, `amountSen`, `status`, and `paidAt` are accepted (`src/lib/validation.ts`). The real provider may send additional fields. Because the original contract was unavailable, strictness was chosen to reject ambiguous input.

**Recommendation:** Confirm the provider payload. If extra fields are expected, use a non-strict schema while still validating required fields.

### Medium: No pagination

Lease detail returns every invoice/payment/allocation, and reports are capped at 120 months rather than paginated. This is fine for assessment-scale data but can become expensive for long-lived leases or large organizations.

**Recommendation:** Add cursor pagination for payments and report rows before production use.

### Low: No file-upload endpoint

The API validates that `slipPath` is scoped to the organization and lease, and storage policies enforce the same path shape, but uploading the actual file is left to Supabase Storage clients. The bucket is private and accepts JPEG/PNG/PDF up to 5 MB.

**Recommendation:** Add a short-lived signed-upload endpoint if clients should not talk to Storage directly.

### Low: Test cleanup relies on a privileged database session

`tests/integration.test.ts` disables user triggers with `SET LOCAL session_replication_role = replica` so test organizations can be deleted despite the append-only audit trigger. This requires a sufficiently privileged local database role.

**Recommendation:** Keep this test-only helper out of production paths. On managed databases without superuser access, use a dedicated cleanup function owned by a trusted role or accept retained test organizations.

### Low: Assessment homepage is still the starter page

The repository is API-first and has no product UI. This is intentional but may look unfinished to a reviewer opening `localhost:3000`.

**Recommendation:** Replace with a short API/status page if presentation matters.

### Low: Operational hardening is out of scope

There is no rate limiting, request-id propagation, structured logging, metrics, or CI configuration. Errors are mapped consistently, and unexpected errors are logged without returning internals to clients.

**Recommendation:** Add rate limiting at the edge and structured logs before exposing the webhook or auth endpoints publicly.

## What was checked carefully

- Integer-only money and strict string parsing; no float arithmetic.
- Inclusive period ranges, month-end clamping, final-period proration, and half-up rounding.
- Deposit ordering and oldest-due-first allocation, including same-day deposit/rent ordering.
- Payment state machine: pending -> approved/rejected/void, approved -> void, terminal-state protection.
- Concurrent approvals: exactly one succeeds when two payments compete for the same outstanding balance.
- Void of an approved payment reverses allocations and restores invoice balances.
- Cross-organization and cross-tenant access returns `404`.
- Role checks: tenants cannot approve/void or create gateway bills; staff cannot approve/void or create leases.
- Idempotent payment submission and duplicate gateway settlement.
- HMAC verification before parsing, amount mismatch rejection, expired-bill rejection, unknown-bill rejection.
- RLS read visibility for tenant, manager, and outsider tokens.
- Data API write attempts are rejected; financial tables are SELECT-only.
- Private storage bucket and presence of all four storage policies.
- Audit update/delete attempts are blocked.
- Database allocation and payment-immutability triggers reject bypass attempts.
- Production build no longer logs swallowed Next.js prerender bailouts.

## Residual requirement risks

These are not code defects but could be mismatches with an unseen brief:

1. Deposit treatment (invoice vs refundable liability).
2. First-period proration policy.
3. Whether tenants may make partial payments without manager approval.
4. Exact gateway payload/signature contract.
5. Whether staff should be able to void payments.
6. Any expected UI or file-upload workflow.

See `DECISIONS.md` for the rationale and the changes each answer would require.
