# F14-70 — Employee backup and restore integrity

**Disposition: IMPLEMENTED / UNIT TESTS + LINT + BUILD GREEN / DATABASE INTEGRATION STILL RUNNING**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Implementation HEAD:** `d23b6f8052d3deb05cc36a549e622003e5ae2686`

## Defect found

The Dexie database already contained four employee stores, but `src/domain/backup.ts` omitted all four from export and import:
- `employees`
- `employeePayTerms`
- `employeeWorkEntries`
- `employeeLedgerEntries`

A successful backup could therefore omit employee profiles, agreements, attendance, and the append-only wage ledger.

## Changes

- Increased portable backup schema version from 2 to 3.
- Added all four employee tables to backup export, validation, restore transaction, and restored-record count.
- Preserved schema-version-2 compatibility: legacy backups are normalized to version 3 with empty employee collections. No existing rows are silently inferred or fabricated.
- Added pre-restore validation for:
  - employee/pay-term same-store ownership;
  - valid positive integer wage and work quantities;
  - work entry → employee/pay-term references and effective-date interval;
  - approved work entries having their linked wage-accrual ledger entry;
  - ledger → employee/work references;
  - reversal original matching store, employee, amount and inverse deltas;
  - no duplicate reversal of one original entry;
  - movement-specific signed delta invariants.

## Tests

Added tests for:
1. round-trip backup and restore of employee, pay term, approved work and wage accrual;
2. rejection of cross-store employee/pay-term references;
3. compatibility with legacy schema-version-2 backups.

GitHub Actions run `48590265712` on `d23b6f8052d3deb05cc36a549e622003e5ae2686`:
- validate (tests, lint, production build): **success**;
- database-integration: **in progress** at report time.

## Safety boundary

This is a local backup/restore repair only. No Supabase employee migration was applied, no live employee rows were created or changed, and no existing business data was deleted. No merge or deployment was performed.

**Remaining:** server-authoritative employee RPCs, secure RLS/grants, operation receipts, feed/snapshot mapping, Outbox producer/worker, hydration/apply, and two-device/offline replay acceptance. Employee payroll is still local-only and must not be represented as cloud-synced.
