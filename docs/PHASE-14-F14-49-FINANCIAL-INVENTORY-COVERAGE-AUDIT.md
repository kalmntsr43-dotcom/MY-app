# F14-49 — Full financial and inventory operation coverage audit

**Status: STATIC SOURCE AUDIT — NOT RUNTIME VERIFIED.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `b96b09ebb7d1f4ca6e057a3b1a131033040667f3`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Scope and method

Read-only crosswalk of:
- domain record families in `src/domain/types.ts`;
- portable business table manifest in `src/data/backupManifest.ts`;
- Outbox event allowlist and entity mapping in `src/data/syncWorker.ts`;
- Change Feed entity allowlist in `src/data/storeChanges.ts`;
- Change Feed application tables and mapping logic in `src/data/applyStoreChanges.ts`;
- portable archive's 26-table inclusion and four device-local exclusions.

This is static code evidence only. No database schema introspection, migrations execution, live Supabase query, browser test, or test suite was run. The crosswalk identifies code-level coverage, not proof that every server trigger or RPC actually emits the expected records.

## 2. Executive result

**The current portable business manifest is broader than the current Change Feed entity contract.** In particular, the domain has four employee-related tables plus employee records, and audit/operation records, but the Change Feed type allowlist and apply table list do not include these families. The current Outbox event allowlist also has no employee ledger/work-entry or day-close event.

This creates a material risk for a future portable-to-cloud relink: a cloud baseline/feed cannot be assumed to reconstruct every imported business/financial record using the currently reviewed Change Feed contract. These entities must remain in explicit HOLD until a server-backed replication/import path is designed and proven.

The audit also distinguishes records that are **historical operation evidence** from records that are **replicated entities**. `operations` and `audits` are in the portable archive but absent from the Change Feed entity allowlist; they cannot be assumed to be replicated just because the primary invoice or movement is replicated.

## 3. Coverage matrix

Legend:
- **Portable**: included in the 26-table portable archive.
- **Outbox**: event type is present in `SUPPORTED_EVENTS`.
- **Feed**: entity type is present in `StoreChangeEntityType` / allowlist.
- **Apply**: a corresponding Dexie table exists in the Change Feed apply table mapping.
- **Disposition**: current evidence-based status, not a release approval.

| Domain/table family | Portable | Outbox | Feed | Apply | Disposition |
|---|---:|---:|---:|---:|---|
| stores | Yes | Setup/link path | Yes | Yes | Partial: dedicated link path; not portable merge |
| products | Yes | created/updated/archived | Yes | Yes | Covered in code; server proof pending |
| productVariants | Yes | created/updated/archived | Yes | Yes | HOLD: F14-04 blocks update/archive; snapshot/feed gaps previously recorded |
| customers | Yes | created only | Yes | Yes | Partial: no customer update event |
| suppliers | Yes | created only | Yes | Yes | Partial: no supplier update event |
| sales + embedded sale lines | Yes | sale.created / sale.cancelled | sale + saleLine | sale table with folded lines | Partial: static contract only |
| purchases + embedded purchase lines | Yes | purchase.created / purchase.cancelled | purchase + purchaseLine | purchase table with folded lines | Partial: static contract only |
| debts | Yes | debt.opening_created only | Yes | Yes | Partial: later debt balance/payment effects rely on related records |
| payments | Yes | payment.created | Yes | Yes | Partial: static contract only |
| paymentAllocations | Yes | embedded in payment flow | Yes | Yes | Partial: must prove complete allocation graph |
| cashAccounts | Yes | cash.opening_created | Not a feed entity in current allowlist | Table exists for snapshot/apply internals | Partial: account opening is not a general change-feed entity |
| cashMovements | Yes | multiple operation wrappers; withdrawal event explicit | Yes | Yes | Partial: event-to-movement coverage needs server proof |
| expenses | Yes | expense.created | Yes | Yes | Partial: static contract only |
| operations | Yes | operation markers used by producers | No | No | **P1 gap:** portable operation evidence is not in Change Feed |
| saleReturns | Yes | sale_return.created | Yes | Yes | Partial: return lines folded into parent |
| purchaseReturns | Yes | purchase_return.created | Yes | Yes | Partial: return lines folded into parent |
| damages | Yes | inventory.damage_created | Yes | Yes | Partial: stock movement side effect must be paired |
| audits | Yes | no standalone event | No | No | **P1 gap:** audit/reason/details not replicated by current feed |
| stockMovements | Yes | embedded in supported operation payloads | Yes | Yes | Partial: must prove every movement has exactly one operation owner |
| stockCounts | Yes | inventory.stock_count_created | Yes | Yes | Partial: boundary/order and stock movement pairing required |
| dayCloses | Yes | no standalone event | Yes | Yes | **P1 gap:** feed can represent it, but no Outbox event is listed |
| employees | Yes | no event | No | No | **P1 gap:** no current feed or Outbox path |
| employeePayTerms | Yes | no event | No | No | **P1 gap:** no current feed or Outbox path |
| employeeWorkEntries | Yes | no event | No | No | **P1 gap:** no current feed or Outbox path |
| employeeLedgerEntries | Yes | no event | No | No | **P1 gap:** financial ledger not in current feed/Outbox path |
| suspendedCarts | Yes | no event in reviewed allowlist | Yes | Yes | Workflow-only partial coverage; verify intended sync policy |

The four excluded device-local tables (`syncOutbox`, `syncEntityMappings`, `syncCursors`, `operationIntents`) are intentionally excluded from portable transfer. Their absence is not itself a defect; it means a dedicated reconciliation protocol must rebuild target mappings and cursor only after authoritative server import receipt.

## 4. Findings

### F49-P1-01 — Employee business and financial families have no reviewed replication path

The domain model and portable manifest include `employees`, `employeePayTerms`, `employeeWorkEntries`, and `employeeLedgerEntries`. The reviewed Change Feed entity union and apply table mapping omit these tables, and the Outbox allowlist contains no corresponding employee events.

Impact: employee pay terms, approved work entries, advances, payments, deductions, reversals, and payable/advance ledger deltas can be present in a portable archive without a proven cloud replication or reconciliation path.

Required action: define employee entity coverage, dependency ordering, immutable ledger operation identity, reversal semantics, and server receipts before allowing these records into any cloud relink. Do not silently exclude them from reconciliation or treat employee balances as opening totals.

### F49-P1-02 — Audit and operation provenance is not represented as a Change Feed entity

Portable archive includes `operations` and `audits`. The reviewed Change Feed entity union and apply table mapping omit both. Outbox uses operation identity to validate individual supported events, but that is not equivalent to replicating the complete operation log or audit record.

Impact: a destination may receive a primary financial document/movement without the full original reason, cancellation/return audit context, or complete operation marker history. Exact duplicate matching and forensic review can become impossible.

Required action: specify a server-backed immutable operation receipt/audit feed or an import staging evidence store. Preserve original operation keys and audit details; never synthesize or rewrite them during import.

### F49-P1-03 — Day-close records are in feed/apply but lack a reviewed producer event

`dayCloses` appears in portable archive and Change Feed/apply allowlists, but no dedicated event appears in `SUPPORTED_EVENTS`.

Impact: feed type coverage alone does not prove local-originated day-close records are pushed to the cloud.

Required action: either prove a separate authoritative server creation path, or add a separately reviewed idempotent event contract. Do not claim day-close replication is complete until proven.

### F49-P1-04 — Customer and supplier updates are not represented in Outbox events

The domain has mutable customer/supplier records; current event list has create events but no update/archive events for either. Change Feed can carry those entity types, but the outbound path is incomplete.

Impact: one device's edits may not reach another device/cloud through the reviewed Outbox path.

Required action: design version/CAS and durable idempotency for update/archive operations before enabling multi-device editing. This audit does not authorize a source-code change.

### F49-P1-05 — Product variant update/archive remain intentionally blocked

The event names are listed, but F14-04 guard fails closed before RPC because server-side CAS + durable idempotency proof is not established. This is a deliberate safety barrier, not a coverage success.

Required action: retain the guard until a separately authorized migration and isolated concurrency proof establish the required contract.

### F49-P1-06 — Derived and embedded child records need graph-closure proof

Sale/purchase lines and return lines are embedded/folded into parent documents in the local model, while Change Feed exposes line entity types and apply code patches parent arrays. Payment allocations are separate records. Cash/stock movements are independent rows.

Impact: row-level allowlist membership does not prove each operation graph is complete or that a line/movement is applied exactly once.

Required action: publish a per-operation cardinality matrix from triggers, RPCs, and domain functions; prove parent-child ordering and idempotent line patching. A graph with missing/duplicate children must HOLD.

### F49-P1-07 — Cash account identity and opening baseline are not equivalent to cash movement coverage

`cashAccounts` exists in portable archive and apply table list, while current Change Feed entity type union includes `cashMovement` but not `cashAccount`. Opening account setup has a separate Outbox event.

Impact: current cash-account opening/balance state cannot be treated as a fully replicated general mutable entity solely from the feed contract.

Required action: prove the authoritative account creation/opening and subsequent balance derivation path; reconcile from movements plus a verified opening baseline, not by adding account balances.

## 5. Coverage requirements before a relink engine

1. Every portable table must have one explicit disposition: replicated entity, immutable operation evidence, derived aggregate, local-only workflow, or explicitly unsupported.
2. Every financial/stock effect must belong to exactly one complete operation graph.
3. Every operation family must identify its authoritative server receipt/fingerprint and its complete side-effect set.
4. Employee ledger and audit/operation provenance gaps must be resolved or the import path must reject archives containing those records.
5. Day-close and customer/supplier mutation semantics must be explicit.
6. Every Change Feed entity must have a source producer or a documented server-generated path.
7. Every Outbox event must map to a supported server RPC and a complete set of feed effects.
8. Parent/child and product/variant dependencies must be complete and validated; no raw remote-ID fallback may be treated as proof of identity.
9. Unknown entities, missing triggers, unsupported event families, or schema version mismatch fail closed.
10. No imported historical record may generate a new ordinary Outbox event.

## 6. Recommended remediation order

- **Wave A — provenance and ledger gaps:** operation receipts/audit replication; employee family design; day-close source path.
- **Wave B — mutable master data:** customer/supplier update contracts; product variant server CAS/idempotency proof (F14-04 remains).
- **Wave C — graph closure:** event-to-effect cardinality matrix for sale, purchase, payment, returns, cancellation, expense, withdrawal, damage, stock count, opening, and employee operations.
- **Wave D — isolated proof:** synthetic end-to-end fixtures for every event family; duplicate replay, lost response, concurrent commit, and Change Feed reconstruction.
- **Wave E — import protocol:** only after A–D, implement server staging/receipt/mapping and atomic local baseline application.

## 7. Acceptance criteria

F14-49 may be marked source-audit complete only when the table above is reviewed against the exact current branch source. It must not be marked release-ready until:
- server trigger and RPC coverage is checked against all migrations;
- all 26 portable business tables have a proven disposition;
- all financial/stock operation families have complete effect graphs;
- employee and audit provenance is supported or the portable import path explicitly blocks them;
- day-close and mutable master data have proven replication paths;
- isolated tests prove no duplicate effect and complete feed reconstruction;
- F14-04 guard and all prior fail-closed barriers remain intact.

## 8. Explicit non-claims and scope

This document records a static cross-file audit only. It does not prove deployed database triggers, effective RPC definitions, live Change Feed contents, server receipts, or production state. No test/lint/typecheck/build, browser IndexedDB, isolated PostgreSQL, Supabase, or device execution was performed.

No source code, `src/domain/`, `src/data/db.ts`, SQL/migrations, Supabase, production records, accounts/stores, `master`, or Vercel changes were made. Portable-imported stores remain local-only. F14-04 remains unchanged.

**Disposition: F14-49 STATIC COVERAGE AUDIT RECORDED / REMEDIATION HOLD. Phase 14 remains NOT VERIFIED / HOLD.**
