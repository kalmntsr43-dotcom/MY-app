# F14-79 — Employee pay-term closure integrity

**Status: IMPLEMENTED / AUTOMATED TESTS ADDED / CI VALIDATION PENDING**  
**Scope:** Repository-only local employee-domain integrity. No SQL or live database changes.

## Finding

The local `closePayTerm()` operation previously updated a pay-term row directly after checking only that the requested end date was not before the start date. It did not:
- reject impossible calendar dates such as `2026-02-30`;
- inspect existing work entries assigned to the pay term;
- prevent closing the term before a later recorded work date;
- execute the read/check/write sequence in one Dexie read-write transaction.

That could leave a work entry outside the effective interval of the pay agreement that was used to record it.

## Change

Updated `src/domain/employeeLedger.ts`:
- added strict calendar-date validation for the closure date;
- moved the term read, overlap checks, later-work check, and update into one Dexie transaction covering `employeePayTerms` and `employeeWorkEntries`;
- rejects a closure date that would overlap another effective agreement for the same employee;
- rejects closure before any work already recorded against the agreement;
- preserves the term unchanged when validation fails.

Updated `src/domain/employeeLedger.test.ts` with tests for:
1. rejecting closure before recorded work and proving no partial update;
2. rejecting impossible calendar dates and proving no partial update;
3. allowing closure on the final recorded work date.

## Boundaries

This change is local Dexie correctness only. It does not enable employee Outbox events, claim cloud payroll support, or replace the F14-76 server-authoritative contract. Employee cloud events remain disabled until the complete server RPC/receipt/feed/snapshot/dispatch slice is implemented together.

No production database, migration history, user data, or deployment was touched.

**Validation:** GitHub Actions must pass before this change is accepted.
