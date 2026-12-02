# AI usage log

This directory records how AI assistance was used for the assessment. It is a factual session summary, not a verbatim model transcript. No credentials, access tokens, or private customer data are recorded here.

## Files

- [`2026-10-25-implementation.md`](./2026-10-25-implementation.md) - implementation session summary, decisions, verification, and follow-ups.

## Working rules used

- Read the repository and framework documentation before changing code.
- Treat the database as the final invariant boundary; do not rely on application checks alone.
- Keep money in integer sen and test the boundary cases.
- Verify claims by running lint, typecheck, tests, build, and real HTTP smoke checks.
- Do not commit secrets. Local `.env` remains untracked.
