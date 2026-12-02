# 2026-10-25 implementation session

## Starting point

- The repository was a fresh Next.js 16 scaffold with no application code.
- The referenced assessment brief and buggy pull request were not present in the workspace.
- Local Supabase was running and had no application migrations.
- The repository is not a git repository.

## Request

Implement the rent collection assessment end to end, including billing, API, database security, seed data, tests, and written decisions/review.

## Work performed

1. Inspected the framework, Supabase configuration, local services, and available skills for Prisma 7 and Supabase/Postgres practices.
2. Defined billing semantics from the prompt: integer sen, deposit invoice, month-anchored schedule, final-period proration, half-up rounding, Malaysia-time overdue status.
3. Wrote `src/lib/billing.ts` and 51 unit tests.
4. Designed and migrated the PostgreSQL schema with organization-scoped composite foreign keys, invoice/allocation guards, payment and gateway transition guards, and append-only audit history.
5. Added RLS read policies, SELECT-only Data API grants, a private storage bucket, and storage path policies.
6. Implemented auth helpers, error envelope, serialization, transaction retry logic, lease/payment/gateway/report services, and all route handlers.
7. Wrote an idempotent seed using the Supabase Admin API and Prisma, including deterministic demo payments and one pending gateway bill.
8. Wrote six integration suites covering HTTP authorization/validation, allocation ordering, reject/void reversal, concurrent approvals, report aggregation, HMAC webhook idempotency, RLS/Data API behavior, private storage, and database guards.
9. Fixed issues discovered during verification: a tenant upsert/unique-index mismatch, a test fixture using an auth user id as a tenant id, a swallowed Next.js prerender bailout during `next build`, and a no-cookie auth path that attempted to call `cookies()` outside a request context.
10. Documented setup, API contract, billing rules, security model, assumptions, and self-review.

## Key decisions

- API-only implementation; no product UI.
- Integer sen everywhere; strict ringgit parsing.
- Oldest-due-first allocation with deposit priority on equal dates.
- Row locks plus database triggers for financial invariants.
- Server writes through Prisma; direct Supabase writes disabled; RLS for direct reads.
- HMAC over raw body, atomic and idempotent gateway settlement.
- Isolated integration-test organizations and users, removed in `afterAll`.

## Verification

```text
npm run lint       -> passed
npm run typecheck  -> passed
npm test           -> 57 passed (51 unit, 6 integration)
npm run build      -> passed
npm run seed       -> passed twice (idempotent)
HTTP smoke test    -> anonymous report 401, authenticated report 200
db lint            -> no schema errors
```

## Assumptions and open questions

The assessment brief was unavailable. Open questions are listed in `DECISIONS.md`: deposit accounting, first-period proration, tenant partial payments, real gateway payload, staff void permission, and any UI expectations.

## Artifact ownership

All generated code, SQL, tests, and documentation were reviewed in-session. The final responsibility for requirement fit remains with the assessment owner because the source brief could not be inspected.
