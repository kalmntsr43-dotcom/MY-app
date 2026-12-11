# Phase 17 — Retry-safe employee pay-term creation

Status: **IMPLEMENTED ON MASTER / APPLIED TO LIVE SUPABASE / CI VERIFICATION PENDING**

## Finding

The dedicated employee cloud API already supports idempotent retries for employee creation, work recording, approvals, payroll movements, and reversals. Pay-term creation was the exception: a response lost after the database committed could leave the client unable to distinguish a successful save from a failed request. Repeating the same intent returned an overlap error instead of the original pay-term ID.

## Change

- Added nullable `employee_pay_terms.idempotency_key` for backward compatibility with any existing rows.
- Added a unique tenant-scoped partial index on `(store_id, idempotency_key)`.
- Replaced the seven-argument `employee_cloud_set_pay_term` RPC with an eight-argument version requiring an idempotency key.
- Retained the original seven-argument RPC as an authenticated-only compatibility wrapper for already-deployed clients; it derives a stable tenant-scoped key and delegates to the new server function.
- Serialized identical intents with a transaction-scoped advisory lock before checking the existing result.
- Exact retries return the original pay-term ID; reuse of the same key with a changed employee, frequency, amount, unit, standard-units count, or effective date is rejected.
- Preserved owner/manager authorization, employee-row locking, interval overlap checks, and atomic closure of the previous open agreement.
- Updated the client to reuse a pending key for the same form intent across reloads, storing only a one-way fingerprint plus the key in local storage; the pending key is cleared only after a successful refresh.
- Expanded the employee SQL regression suite with exact-replay, changed-payload rejection, and single-row assertions.

## Production change

Applied migration `phase17_employee_pay_term_idempotency` to Supabase project `yazhaltlreodwbyeclus`. The new column is nullable, so existing pay-term rows remain valid. A rollback-only production smoke test created a synthetic employee and pay term inside a transaction, replayed the exact request, rejected a changed amount, verified one row, and rolled the transaction back.

## Release boundary

This is a focused reliability improvement to the existing dedicated employee cloud RPC path. It does not enable employee records in the generic cashier sync feed, and it does not create an offline employee-write queue. Existing cloud refresh behavior remains unchanged.
