# Phase 10.27 — Cash withdrawal and expense sync integration tests

Date: 2026-12-08

## Verified behavior

- Cash withdrawal sync posts the requested outflow and stores a local-to-remote cash-movement mapping.
- Replaying the same withdrawal event returns the original movement without duplication.
- Reusing the event key with a changed amount is rejected.
- A withdrawal that would overdraw the account is rejected when negative cash is disabled.
- Expense sync creates the expense and linked cash movement and records both local-to-remote mappings.
- Replaying the same expense event returns the original expense without duplication.
- Expenses cannot spend more cash than is available.
- Conflicting expense or cash-movement identity mappings reject the event and roll back the cash debit and underlying record.
- Failed operations leave the cash balance, cash movements, and expense records unchanged.

## CI result

On commit `4a457802d6a947e222d9f87d9c685c81ce16940e`:

- All migrations applied from an empty local Supabase database.
- Application tests passed.
- Production bundle build passed.
- Seven database test files passed with 175 assertions total.
- Local Supabase stopped successfully.

## Remaining limits

- Sale, purchase, and payment sync wrappers still need direct local Supabase integration tests with their identity mappings and related debt/line allocations.
- Other wrappers, concurrency, and complete outbox delivery remain untested.
- No production Supabase project has been modified.
