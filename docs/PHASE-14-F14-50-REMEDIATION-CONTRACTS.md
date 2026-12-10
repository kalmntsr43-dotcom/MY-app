# F14-50 — Remediation contracts for uncovered financial and provenance families

**Status: CONTRACT DESIGN ONLY — NOT IMPLEMENTED OR EXECUTED.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `6d0f16e69d6423ea18515c5ce7687d4715d61b97`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Purpose and safety boundary

Translate F14-49's coverage findings into implementation-ready contracts for:
1. employee master/pay terms/work entries/employee ledger;
2. immutable operation provenance and audit records;
3. day-close records;
4. customer/supplier mutations;
5. cash-account opening and subsequent cash movement history;
6. complete operation-to-effect graph receipts.

This document is a design specification only. It does not authorize changes to `src/domain/`, Dexie schema, SQL/migrations, Supabase, production records, store/account data, `master`, or Vercel. Do not add event names to the production worker or enable cloud relink until the server-side contract and isolated tests are separately authorized and proven.

Default behavior for any unsupported, incomplete, ambiguous, or stale graph is **HOLD**. Imported history must never be replayed as new business operations.

## 2. Correction to F14-49

F14-49 incorrectly described `cashAccount` as absent from the Change Feed entity allowlist. Reinspection of the current branch shows:
- `cashAccount` is present in `src/data/db.ts` `SyncEntityType`;
- it is present in `src/data/storeChanges.ts` `StoreChangeEntityType` and the accepted entity list;
- it is mapped to `cashAccounts` in `src/data/applyStoreChanges.ts`;
- `cash.opening_created` maps to `cashAccount` in the worker.

Therefore the claim that cashAccount itself is missing from Change Feed is withdrawn. The remaining concern is narrower: prove that account creation/opening, opening balance, and all later cash effects have one authoritative and complete server representation, and that stored balance is not added to movement-derived balance twice. This correction does not change the separate F49 findings about employee, operation/audit, day-close producer, and mutable party updates.

## 3. Shared contract: operation envelope and effect graph

Every cloud-capable business command must resolve to one immutable server operation receipt with:

- `store_id`;
- stable `operation_id` and `operation_type`;
- stable client intent/idempotency key;
- canonical payload hash and canonicalization version;
- authenticated actor and authorization decision;
- server commit timestamp and target store revision;
- result identity and result hash;
- a complete typed effect manifest (entity type, entity ID, role, expected cardinality);
- reversal/cancellation linkage where applicable.

### 3.1 Identity and replay

- Unique scope: `(store_id, idempotency_key)`; never global across stores.
- Same key + same canonical payload: return the original committed receipt and result without inserting any effect again.
- Same key + different payload: deterministic hard conflict; do not mutate the prior receipt.
- A new key is not evidence of a new business intent; caller must persist intent before mutation and reuse it after reload/lost response.
- Local `operations` rows and Outbox rows are useful evidence but are not authoritative proof of a remote commit.
- Do not deduplicate by names, phone numbers, dates, amounts, balances, or fuzzy content similarity.

### 3.2 Effect graph closure

The server receipt must enumerate every financial, inventory, reference, audit, and child-row effect produced by the operation. For each operation, prove:
- expected count and identity of primary records;
- exact child rows and allocation rows;
- cash movements;
- stock movements and variant references;
- debt changes and payment allocations;
- audit/reversal rows;
- parent/reference relationships;
- Change Feed revisions emitted for the committed graph.

A successful RPC response is not enough unless its receipt proves the complete graph. A partial graph or unknown side effect is HOLD.

### 3.3 Atomicity

Receipt, primary rows, effect rows, mappings needed for the operation, and one committed revision must be part of one database transaction. No visible receipt may exist for an uncommitted operation, and no successful receipt may omit one of its declared effects.

## 4. Employee domain contract

### 4.1 Entity coverage and dependency order

Add a reviewed server/feed contract for these four currently local table families:
- `employees`;
- `employeePayTerms`;
- `employeeWorkEntries`;
- `employeeLedgerEntries`.

Proposed dependency order:
1. employee;
2. pay term (references employee);
3. work entry (references employee and pay term);
4. ledger entry (references employee and optionally work entry / related entry / reversal target).

The feed must include all four entity types and the apply path must map every foreign key through typed mappings. No raw remote-ID fallback may be treated as successful resolution for employee references. Unknown or missing employee/pay-term/work/ledger mappings fail the entire affected revision or operation graph; never partially apply a ledger entry.

### 4.2 Employee ledger is append-only

The authoritative financial facts are the ledger entries' signed `payableDelta` and `advanceBalanceDelta`, not a copied employee balance. Preserve:
- movement type;
- amountYer;
- dateKey;
- employee ID;
- workEntryId;
- relatedEntryId;
- reversalOfId;
- payment channel;
- description/reason;
- immutable idempotency key.

Never merge two ledger entries because their net deltas are equal. Never replace a ledger with an opening payable/advance balance unless a separately authorized, audited conversion contract proves the opening and complete history.

### 4.3 Employee operation graph contracts

| Command | Required graph | Critical invariants |
|---|---|---|
| Create employee | employee + operation receipt | Stable intent; scoped authorization; duplicate replay returns same employee |
| Change employee status | versioned employee update + receipt | CAS on base version; no retroactive deletion of ledger history |
| Create pay term | pay term + employee reference + receipt | Effective date range does not overlap; old term closure and new term insertion are atomic |
| Close pay term | versioned pay-term update + receipt | Effective end cannot precede start or invalidate existing approved work |
| Record work | draft work entry + receipt | Stable intent key; exact employee/pay-term/date/unit/quantity |
| Approve work | work status transition + exactly one wage accrual ledger entry + receipt | One-to-one workEntryId; same committed transaction; server calculates amount from authoritative pay-term snapshot |
| Post bonus/payment/deduction/advance/repayment/recovery | exactly one ledger entry + receipt | Stable intent; signed deltas validated against current server balance under serialization/CAS |
| Reverse ledger movement | one reversal entry + original link + receipt | At most one successful reversal per original; opposite deltas; required reason; no deletion or rewrite |

### 4.4 Idempotency risks found in current local implementation

Static review of `src/domain/employeeLedger.ts` identifies two key-design issues that the future cloud contract must not copy blindly:
- `postEmployeeMovement` currently derives its idempotency key from employee, description, date, movement type, and amount. Two genuinely separate same-day actions with identical values can collide and return the prior row. The cloud design must use a persisted operation-intent UUID, not a content-derived key.
- `reverseEmployeeMovement` currently creates a random key and checks for an existing `reversalOfId` before inserting. A server implementation must enforce one reversal per original with a database uniqueness/CAS rule, not rely on a client-side pre-check.

The local implementation currently creates work-entry keys before approval and reuses that key for the wage-accrual ledger entry. Preserve that relation as explicit receipt linkage, but prove that the work record and ledger entry are committed exactly once.

### 4.5 Balance reconciliation

For each employee, independently reconcile:
- payable balance = sum of all verified `payableDelta` entries from a verified opening (if any);
- advance balance = sum of all verified `advanceBalanceDelta` entries from a verified opening (if any).

Also verify semantic consistency between movement type and signed deltas, work approvals and wage accruals, reversals and original entries, and employee/store ownership. Do not infer balances from `amountYer` alone. If an opening baseline is not proven, the employee dimension is incomplete and import is HOLD.

## 5. Operation and audit provenance contract

### 5.1 Distinct purposes

Keep separate:
- `operations`: local operation log / stable local evidence;
- `audits`: reasoned business audit record (cancellation, return, damage, stock count);
- server operation receipt: authoritative commit and idempotency evidence;
- Change Feed: ordered replication of committed entity changes.

One must not be substituted for another. In particular, a client-side operation log is not proof that the server committed the operation, and a primary invoice is not a substitute for its cancellation/return reason.

### 5.2 Replication contract

Provide immutable feed entities (or an equivalent receipt/audit stream) for operation provenance and audit records. Each record must include:
- original ID and scoped store;
- operation/action type;
- stable idempotency key;
- reference to the exact business entity;
- date and server commit revision;
- reason/details without lossy rewriting;
- actor identity from authenticated server context;
- reversal/correction linkage.

Updates that correct an audit description should be represented by a new append-only correction record, not overwrite the original evidence. Any unsupported hard delete must remain fail-closed and must not cause manual cursor skipping.

### 5.3 Operation-to-audit consistency

For each cancellation, return, damage, stock count, and any other audited command, the receipt must declare whether an audit row is mandatory and its exact reference. The transaction must either create all required records or none. The report must flag missing audit evidence even when cash and stock totals happen to balance.

## 6. Day-close contract

A day close is a reconciliation/control snapshot, not a cash movement.

Required record:
- store and business date;
- expected cash and actual counted cash;
- signed difference;
- creation intent key;
- actor and server commit metadata;
- target revision;
- exact cash-account/baseline reference used for expected cash.

Rules:
1. One day-close operation key replays to the same record.
2. The same store/date may have multiple records only if an explicit versioned recount/revision policy is approved; never silently overwrite a prior close.
3. A recount must link to the prior close and preserve both observations.
4. Day close must not add or subtract cash from the cash ledger merely because a difference exists.
5. Expected cash must be derived from the defined opening plus the exact in/out movement set through the close boundary; define timezone/business-day cutoff explicitly.
6. The feed must carry dayClose records and the source producer must create a durable Outbox event or use a separately proven server-generated path.
7. Feed revision must include the close record atomically with its operation receipt; no partial close visible to another device.

Until the producer and boundary semantics are proven, day-close records in portable archives remain an unresolved reconciliation dimension.

## 7. Customer and supplier mutation contract

Customer/supplier records have mutable fields and financial references. Before adding update/archive events:
- add explicit base version/revision to the update command;
- compare-and-swap the base version on server;
- bind durable idempotency to the full normalized update payload;
- enforce store ownership and role authorization server-side;
- preserve stable entity mapping and feed revision;
- define archive behavior while debts, payments, invoices, or historical references exist.

Archiving a party must never delete its history or detach debt/payment references. Conflicting concurrent edits must produce a conflict record with both local and remote versions available for resolution; never silently last-write-wins financial references.

## 8. Cash account and movement contract

Correction from F14-49: `cashAccount` is already listed in the reviewed feed/apply entity contract. The remaining work is effect semantics and proof.

- Account creation/opening establishes exactly one verified opening baseline.
- Every cash movement references one typed business operation and has a signed direction/amount.
- A movement may be created only once per operation effect identity.
- Cash balance is derived from opening baseline plus signed movements; do not add a server-returned closing balance to movement sums.
- Sales, purchases, customer/supplier payments, expenses, withdrawals, returns, cancellations, damage/stock-count cash effects (where actually defined by domain) must each have explicit expected cash movement cardinality.
- A command that does not affect cash must not create a zero-value or synthetic movement merely to make the graph look complete.
- Feed revisions must carry account baseline changes and cash movements in a way that reconstructs the same balance on a clean second device.

## 9. Proposed Change Feed entity additions

Subject to separate implementation authorization and migration review, the currently missing employee/provenance families require a versioned contract for:
- `employee`;
- `employeePayTerm`;
- `employeeWorkEntry`;
- `employeeLedgerEntry`;
- `operation`;
- `audit`.

Existing `dayClose` entity support must be retained and paired with a proven producer. Existing `cashAccount` support must be retained; this document does not propose adding it again.

Entity additions require a complete chain: server table/trigger or receipt projection → read feed RPC → TypeScript allowlist → mapping/reference resolver → Dexie apply table → backup manifest → tests. Every layer must be updated as one reviewed release unit. No partial allowlist-only change.

## 10. Required isolated fixtures

Before enabling any of these contracts, implement and execute isolated tests covering:
1. employee create + duplicate same-key replay;
2. two distinct same-day identical employee payments with different intent keys;
3. same employee key with changed payload rejection;
4. work approval racing on two independent sessions, exactly one wage accrual;
5. reversal racing twice, exactly one reversal;
6. reversal of reversal rejected unless a separately specified correction command exists;
7. pay-term change concurrent with work approval;
8. employee cross-store reference rejection;
9. missing employee mapping prevents partial ledger apply;
10. employee opening balance missing → HOLD;
11. operation receipt present but audit row missing → HOLD;
12. cancellation reason/audit and financial reversals atomic;
13. day-close replay returns same close, no cash movement added;
14. two day closes/recount preserve both observations and explicit linkage;
15. day-close cutoff boundary with late-arriving movement;
16. customer/supplier stale base update conflicts;
17. party archive with outstanding debt preserves references;
18. cash opening + movements reproduce balance exactly once;
19. cash movement duplicate key + changed payload rejected;
20. Change Feed revision containing parent and all children applies atomically;
21. unknown entity/table/schema version fails closed;
22. imported historical rows create no new Outbox event.

Tests must use isolated disposable PostgreSQL and browser IndexedDB contexts. A mock in-memory receipt map is not server idempotency proof.

## 11. Implementation sequence and release gates

- **F14-51:** inventory exact server-side migration/trigger/RPC definitions for employee, operation, audit, day-close, and party mutations; reconcile deployed/effective definitions with repository migration history.
- **F14-52:** specify and review server operation receipt + append-only provenance schema and employee ledger uniqueness/CAS constraints.
- **F14-53:** specify Change Feed entity additions and atomic local mapping/apply behavior, including backup compatibility.
- **F14-54:** implement only after separate authorization; no mixed rollout where one side of the feed/apply contract is missing.
- **F14-55:** isolated concurrency/idempotency/reconstruction tests and evidence report.
- **F14-56:** only after proof, revisit portable import reconciliation and relink activation gates.

Acceptance requires all 22 fixtures, full table/entity/event crosswalk, exact server migration/RPC evidence, actor authorization, append-only history, target revision CAS, no duplicate financial/stock effect, and atomic receipt/feed/local apply.

## 12. Explicit non-claims and scope

This document is design-only. It does not prove deployed server schema, trigger coverage, RPC behavior, authorization, or live data. No tests/lint/typecheck/build, browser IndexedDB, isolated PostgreSQL, Supabase, or device execution was performed.

No source code, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production data, stores/accounts, `master`, or Vercel changes were made. F14-04 remains unchanged. Portable-imported stores remain local-only.

**Disposition: F14-50 CONTRACTS RECORDED / IMPLEMENTATION HOLD. Phase 14 remains NOT VERIFIED / HOLD.**
