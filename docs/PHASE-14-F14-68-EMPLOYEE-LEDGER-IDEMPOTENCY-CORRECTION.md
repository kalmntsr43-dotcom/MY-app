# F14-68 — Employee ledger local idempotency correction

**Status: CODE + UNIT TESTS ADDED / FINAL CI PENDING**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Pre-write HEAD:** `cff0b1fb12f3cb8a683073c779a3026999987de9`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Defect

`postEmployeeMovement()` previously derived the idempotency key from employee ID, description, date, movement type, and amount. Two legitimate movements with identical business values therefore collided and the second was silently returned as the first. This could under-record two distinct wage payments, deductions, advances, or repayments.

The previous duplicate path also returned an existing row without comparing the incoming payload, so accidental reuse of the derived key with changed details was not rejected explicitly.

## 2. Correction

The function now accepts an optional caller-supplied stable `idempotencyKey`. When omitted, a fresh UUID is generated for a new independent command. The resulting key is persisted on the immutable ledger row.

When a key already exists:
- same employee, movement type, amount, date, description, reason, and payment channel → return the exact existing ledger row;
- any changed business field → reject with `مفتاح الحركة مستخدم لبيانات مختلفة.`.

A caller that needs retry-safe behavior after a lost response must persist and reuse its original key. Separate legitimate movements must use separate keys.

## 3. Tests added

Three tests now cover:
1. two identical-value payments without a shared intent key both persist as separate ledger entries;
2. same-key/same-payload replay returns the original row and does not add a second entry;
3. same-key/changed-amount replay is rejected.

The tests use fake IndexedDB and synthetic store/employee records only.

## 4. Scope and known limitation

This corrects local Dexie ledger command identity only. It does **not** implement employee cloud synchronization. The live Supabase project still has no employee/pay-term/work-entry/employee-ledger tables, and the sync worker, snapshot hydration, mapping and change-feed contracts do not yet include these entities. Do not describe employee balances as synchronized across devices until that complete server-authoritative path is implemented and tested.

## 5. Safety

No Supabase production schema/data was changed. No account/store/business records were changed. No merge to master or deployment was performed.

**Disposition: F14-68 LOCAL EMPLOYEE MOVEMENT IDEMPOTENCY CORRECTED / CLOUD EMPLOYEE SYNC STILL RELEASE-BLOCKING.**
