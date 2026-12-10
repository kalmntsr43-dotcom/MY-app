# F14-48 — Financial and inventory reconciliation engine contract

**Status: DESIGN + SYNTHETIC FIXTURES ONLY — NOT IMPLEMENTED OR EXECUTED.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `8a9c09acd29e4804460f182133b54d06adf6a0e3`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`

## 1. Purpose and safety decision

Define how a future portable-import reconciliation engine proves that imported history will not add sales, cash, debt, or stock effects a second time.

This is a validation contract, not a sync implementation. Imported historical rows must never be emitted as new Outbox operations. No imported balance is added to a cloud balance. No live ledger row is replaced, deleted, or silently rewritten.

**Default result is HOLD** when operation identity, effect graph, source freshness, target revision, or any ledger relationship cannot be proven. A numerically balanced result is not sufficient evidence of common history.

## 2. Data families in scope

The current domain model exposes these relevant record families:

- Sales and sale lines; purchases and purchase lines.
- Debts, payments, and payment allocations.
- Cash accounts and cash movements.
- Expenses and operation log.
- Sale returns, purchase returns, cancellation/audit records.
- Stock movements, stock counts, damage records, products and variants.
- Employee ledger families and any other append-only financial effects discovered in the final manifest audit.

The engine must use an explicit versioned allowlist. Unknown table, operation type, movement type, or schema version fails closed. YER monetary values and quantities must be validated as safe integers; no floating-point rounding or silent coercion is allowed.

## 3. Reconciliation units and graph closure

The unit of comparison is a complete business-operation graph, not an isolated invoice or aggregate row.

For each operation marker, resolve and validate all related records:
- exactly one expected primary business document, unless that operation family explicitly permits another cardinality;
- every line and its product/variant references;
- corresponding stock movements where the operation semantics require them;
- cash movements where cash was received, paid, refunded, or withdrawn;
- debt creation/settlement and payment allocations where credit is involved;
- linked return/cancellation and audit evidence;
- employee effects where applicable.

A graph is incomplete if a required child is missing, if a child points to another store, if a reference is unresolved, or if the same effect is claimed by two distinct operation graphs. Do not infer missing children from totals.

The exact cardinalities and effect rules for each operation family must be frozen from domain source and server RPC/migration evidence before implementation. This design does not invent missing domain behavior.

## 4. Required independent reconciliation dimensions

Every report must provide the following dimensions separately. Never collapse them into one “balanced” flag.

### 4.1 Operation and document coverage

For each source operation:
- classify it as exact authoritative match, source-only, target-only, possible duplicate, changed-content conflict, incomplete graph, or unsupported;
- count source and target operations by type and disposition;
- verify every document is referenced by the correct operation marker;
- verify no document/effect is claimed by multiple operation graphs;
- compare canonical line identity, quantities, unit, price/cost, discounts, totals, status, and reversal links;
- treat identical invoice number/date/total as a candidate only, never as identity proof.

### 4.2 Cash ledger

Normalize each cash movement to a signed delta using its explicit `direction` and non-negative integer `amount`:

`signed_cash_delta = direction == "in" ? amount : -amount`

For a selected, fully covered period and account:

`expected_closing = opening_balance + sum(signed_cash_delta)`

Compare:
- opening balance and opening date;
- complete movement set and operation graph membership;
- calculated closing balance against the authoritative account balance;
- movement count, signed total, and per-operation cash effect.

The equation is valid only when the selected movement set is complete and account scope is known. Missing history, mixed accounts, or an unverified opening snapshot invalidates the calculation. Do not add the source closing balance to the target closing balance.

### 4.3 Debt and payment allocations

For each debt, verify:
- party type and party identity;
- originating reference;
- original amount;
- every payment allocation, allocation order, and payment reference;
- returns/cancellations or other domain-supported adjustments;
- remaining amount and settled state against the domain's authoritative debt calculation.

At minimum, each payment's allocation sum must not exceed the payment amount, and each allocation must reference a debt of the same store and compatible party. Any unallocated remainder must be accounted for by the documented payment semantics; never silently assign it to another debt.

Do not assume that `originalAmount - sum(payment allocations)` is universally sufficient where returns, cancellation, opening debt, or other adjustments exist. The exact debt equation must be derived from the authoritative domain implementation and verified server-side before coding. If the full adjustment history is unavailable, mark the debt dimension incomplete and HOLD.

### 4.4 Inventory quantity and value

For each product and variant independently:

`expected_quantity = verified_opening_quantity + sum(quantityChange)`

`expected_stock_value = verified_opening_value + sum(costImpact)`

Compare the derived values with target ledger-derived values and stored aggregates. The opening baseline must be proven and must not duplicate an opening movement.

Validate:
- every movement's product/variant/store reference;
- movement type and originating operation graph;
- signed quantity and cost impact semantics;
- returns/cancellations as separate compensating movements;
- stock-count differences against the recorded system quantity and actual quantity at the count boundary;
- no variant movement is silently rolled into the parent product or vice versa.

A stock count is not permission to overwrite prior movement history. If the engine cannot establish the exact count boundary and movement order, the inventory dimension is HOLD.

### 4.5 Profit and cost

Profit is a derived report, not an identity key and not a source of import rows. Reconciliation must compare the underlying sale lines, cost snapshots/stock cost impacts, returns, and cancellation effects using the existing domain's valuation policy. Do not introduce a new cost valuation method or recompute historical cost using today's product purchase price.

### 4.6 Cross-ledger consistency

Check the relationships among:
- sale/purchase totals and their cash/credit split;
- payment totals and allocation totals;
- debt movements and payment allocations;
- cash movements and operation references;
- stock movements and document line quantities;
- returns/cancellations and their compensating financial/stock movements.

The exact sign/cardinality matrix must be extracted from the current domain and server RPC source before implementation. A mismatch is a conflict; the engine must not “repair” it by manufacturing balancing rows.

## 5. Comparison rules

| Condition | Classification | Automatic action |
|---|---|---|
| Same authoritative operation receipt and identical complete effect graph | Exact proven match | Reuse target identity; zero new effects |
| Same authoritative identity, changed payload or effects | Changed-content conflict | HOLD |
| No target identity/receipt, complete source graph | Source-only candidate | Stage only; explicit import policy required |
| Similar fields but no common authoritative identity | Possible duplicate | HOLD |
| Header matches but one child/ledger effect differs | Partial graph conflict | HOLD |
| Missing cash/debt/stock opening or movement history | Incomplete baseline | HOLD |
| Duplicate effect claimed by multiple operations | Double-claim conflict | Reject report |
| Target revision changed since comparison | Stale report | Recompute and re-approve |
| Any unsupported or cross-store reference | Invalid graph | Reject session |

A zero numerical delta does not prove identical history. Two different sets of sales and reversals can net to the same cash or stock balance. Identity and graph closure are mandatory in addition to arithmetic checks.

## 6. Deterministic report contract

The report is immutable and bound to:
- import session ID;
- archive manifest and canonical digest;
- reconciliation protocol version;
- target store and target revision/snapshot boundary;
- exact source and target row counts by entity family;
- operation graph counts and dispositions;
- per-dimension opening, additions, reversals, derived closing, observed closing, and delta where those values are meaningful;
- all missing references, duplicates, ambiguous matches, unsupported records, and conflicts;
- complete source-to-target mapping proposal;
- report digest.

The report must show integer amounts in YER and quantities with their explicit units. It must not hide negative deltas, incomplete periods, or unverified opening balances. No “pass” may be emitted while any required dimension is unknown.

Owner approval is bound to the exact report digest and target revision. Any change invalidates approval.

## 7. Synthetic fixtures (expected outcomes; not executed)

All values below are artificial test data, not production observations. Each fixture must run in an isolated deterministic test database with no Supabase credentials and no real shop data.

### Fixture A — Exact duplicate sale, already committed in target

Source and target have the same authoritative operation receipt, same operation family and request fingerprint, and the same complete sale graph. Example graph: sale total 1,000 YER, cash received 600, credit 400, one product line with quantity 2; target already contains its matching stock and cash effects.

Expected:
- one exact operation match;
- no inserted sale, line, debt, cash movement, or stock movement;
- target cash delta = 0 YER;
- target debt delta = 0 YER;
- target stock quantity delta = 0;
- same receipt returned on repeated reconciliation/commit request.

### Fixture B — Similar sale, different operation identity

Two independent sales both have total 1,000 YER, same date, same product and quantity, but different authoritative operation IDs/receipts.

Expected:
- never deduplicate by amount/date/lines;
- classify as distinct operations or possible duplicate requiring policy review;
- no automatic merge;
- no target write during prepare/match.

### Fixture C — Same operation key, changed payload

The source claims a key already recorded by the server, but the normalized payload or any required effect differs.

Expected:
- hard idempotency conflict;
- session cannot commit;
- no new ledger effects;
- preserve both evidence sets for investigation.

### Fixture D — Partial sale graph

Target has the matching sale header and line, but source/target stock movement or cash effect differs or is missing.

Expected:
- partial graph conflict;
- no “exact match” based on header;
- no compensating row generated automatically;
- HOLD.

### Fixture E — Cash ledger exact replay

Verified opening cash is 5,000 YER. A complete movement set contains +1,000, -300, +200 YER, giving derived closing cash 5,900 YER. Source and target carry the same authoritative movements.

Expected:
- both derive 5,900 YER;
- reconciliation delta is 0 YER;
- importing the archive does not add 900 YER or any movement a second time.

### Fixture F — Cash total matches but history differs

Source has +1,000 and -500 YER; target has +700 and -200 YER, with the same opening cash and same net delta. The movement identities differ.

Expected:
- arithmetic totals may match;
- operation graph identity does not;
- classify as history mismatch/possible duplicate;
- HOLD, never merge on net balance.

### Fixture G — Debt payment allocation duplication

A 2,000 YER payment is allocated 1,200 + 800 YER across two debts. An archive replay proposes the same payment and allocations.

Expected:
- exact authoritative match gives zero debt/cash change;
- allocation sum equals payment amount;
- repeated commit returns same receipt;
- no second payment or second allocation.

### Fixture H — Allocation overrun

A 2,000 YER payment graph contains allocations totaling 2,100 YER.

Expected:
- validation failure;
- no commit and no balance adjustment.

### Fixture I — Stock movement exact replay

Verified opening stock is 10 units. A sale movement is -2 and a purchase movement is +5; derived closing is 13. Both operations have proven exact target matches.

Expected:
- derived quantity remains 13;
- imported replay contributes zero quantity and zero cost impact;
- no new stock movement.

### Fixture J — Stock count with stale baseline

Archive has a stock count whose recorded system quantity is 13, actual quantity is 11, but target has later movements and no provable revision boundary.

Expected:
- count graph cannot be replayed as a current adjustment;
- target revision mismatch or unknown ordering;
- HOLD and request a new comparison boundary.

### Fixture K — Return/cancellation graph

A sale and its return/cancellation exist on both sides, with all documented compensating cash, debt, audit, and stock movements present and authoritative identities matching.

Expected:
- recognize the complete historical graph once;
- no duplicate reversal;
- original sale is not deleted or rewritten;
- append-only history remains intact.

### Fixture L — Cross-store or missing reference

A payment allocation references a debt from another store, or a stock movement references a missing product variant.

Expected:
- reject graph/session;
- no fallback to raw remote UUID;
- no mapping guess and no live writes.

### Fixture M — Repeated and concurrent commit

Two workers submit the same approved report and import request key concurrently; one caller loses the response after server commit.

Expected:
- one durable commit and one receipt;
- both callers resolve to the same receipt;
- no duplicated rows or ledger effects;
- client retries by reading the same receipt, never by generating a new key.

### Fixture N — Target changes after approval

A target sale/payment/stock movement is committed after report generation but before import commit.

Expected:
- revision compare-and-swap fails;
- approval becomes stale;
- no import commit;
- full reconciliation reruns against the new target revision.

## 8. Acceptance gates before implementation

- [ ] Extract and document exact operation-to-effect cardinalities from current domain functions and server RPC/migrations.
- [ ] Prove all required tables and references are included in the portable archive manifest.
- [ ] Prove opening baselines and period completeness; otherwise explicitly HOLD.
- [ ] Define canonical graph serialization/versioning and server-side digest recomputation.
- [ ] Prove authoritative operation receipts exist for every operation family intended for exact deduplication.
- [ ] Define debt adjustment semantics from the actual domain implementation; do not assume a simplified formula.
- [ ] Define stock count ordering and product/variant valuation semantics.
- [ ] Build isolated synthetic fixtures A–N and assert zero effects on exact replay.
- [ ] Prove same-key concurrent commit, changed-payload rejection, lost-response receipt recovery, and target-revision CAS.
- [ ] Prove report approval binds exact manifest/report/target revision.
- [ ] Prove local apply of receipt + mappings + cursor is atomic and sync remains disabled on any failure.
- [ ] Complete a full independent review before authorizing SQL or server implementation.

## 9. Explicit exclusions and status

This work does not implement a reconciliation engine, synthetic test code, staging schema, RPC, receipt, cursor, mappings, local apply, or sync activation. Fixtures above are specifications and expected outcomes, not test results.

No Vitest, lint, typecheck, build, browser IndexedDB, isolated PostgreSQL, Supabase, production, or device test was run. No SQL, migration, production data, `src/domain/`, `src/data/db.ts`, account/store records, `master`, or Vercel changes are authorized by this document.

**Disposition: F14-48 DESIGN RECORDED / IMPLEMENTATION HOLD.** Portable-imported stores remain local-only. A numerically balanced ledger without authoritative identity and complete operation graphs is not safe to merge.
