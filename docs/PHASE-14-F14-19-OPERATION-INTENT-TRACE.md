# F14-19 — UI-to-domain operation intent trace

**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Baseline:** `f19eeb19998aad29909bbe1f9314328309572cbd`  
**Scope:** Trace user actions through feature screens into domain operations and the local Outbox. Read-only audit and documentation only.

## 1. Main finding

The application does not currently implement a durable `operationIntentId` spanning the UI action, domain operation and Outbox. Several screens create `crypto.randomUUID()` immediately before each domain call. The domain correctly treats the supplied key as the idempotency identity, but the UI does not retain that key across a failed/ambiguous call or process restart. A second attempt can therefore become a new operation rather than a replay of the original intent.

The `savingAction` / `saving` / `variantBusy` guards prevent ordinary concurrent clicks while the current component call is in flight. They do not protect a retry after the call rejects, a lost local response, a component remount, or application restart.

## 2. UI-to-domain trace matrix

| User action / screen | UI key behavior | Domain entry | Retry/restart assessment |
|---|---|---|---|
| Quick sale — `QuickSaleScreen.tsx` | Creates `crypto.randomUUID()` inside `checkout()` | `createSale` | New key on each checkout attempt. In-flight saving guard helps only during one mounted call. No durable pending intent. |
| Purchase — `PurchasesScreen.tsx` | Creates `crypto.randomUUID()` inside `savePurchase()` | `createPurchase` | Same gap: retry after ambiguous failure creates a new key. |
| Customer/supplier payment — `DebtScreen.tsx` | Creates UUID inside `pay()` | `createPayment` | Same gap. |
| Expense / cash withdrawal — `CashScreen.tsx` | Creates UUID inside `addExpense()` for either action | `createExpense` / `createWithdrawal` | Same gap. |
| Day close — `CashScreen.tsx` | Does not pass a key | `closeDay` defaults to a new UUID | Retry after ambiguous result gets a new key. Domain date uniqueness limits duplicate close rows, but this is not intent-key replay. |
| Sale return / purchase return — `ReturnsScreen.tsx` | Creates UUID inside each submit handler | `createSaleReturn` / `createPurchaseReturn` | Same gap. |
| Sale/purchase cancellation — `ReturnsScreen.tsx` | UI creates UUID for each cancel action (separate handlers) | `cancelSale` / `cancelPurchase` | Same gap if user repeats after ambiguous response; domain accepts caller key. |
| Stock count — `InventoryScreen.tsx` | Does not pass a key | `recordStockCount` wrapper defaults to UUID | New key on each invocation; no UI intent retention. |
| Inventory damage — `InventoryScreen.tsx` | Creates UUID inside `damage()` | `recordDamage` | Same gap. |
| Product create/update/archive — `ProductsScreen.tsx` | UI passes no operation key | `saveProduct` / `archiveProduct` | Domain constructs timestamp-derived keys; repeated same-intent invocation may produce a different key. |
| Variant create/update/archive — `ProductsScreen.tsx` | UI passes no operation key | `createProductVariant` / `updateProductVariant` / `archiveProductVariant` | Create key is based on persisted variant ID; update/archive use fresh timestamp. F14-04 continues to block update/archive sync. |
| Initial setup — `FirstRunWizard.tsx` / `setup.ts` | Setup input carries a request key; setup module derives child keys | `completeSetup` | Better protected: same setup request key and fingerprint can replay/reject changed input. Confirm wizard persistence/recovery separately if setup restart semantics are needed. |

## 3. Domain idempotency and Outbox behavior

- Financial and inventory domain operations accept a caller-supplied key, check the store-scoped operation log for that key inside their Dexie transaction, and persist the same key in operation/business/audit records and Outbox.
- The Outbox uses `[storeId+idempotencyKey]`; same event type and equivalent payload returns the existing row, while conflicting reuse is rejected.
- These protections work when the same key reaches the domain again. They cannot infer that two separate UUIDs from the UI represent the same human intent.
- The Outbox and portable backup preserve an already-enqueued key. They do not persist an unsubmitted UI intent key before the domain transaction begins.
- The component-level busy guards reduce rapid double-submit but are not durable idempotency controls.

## 4. Highest-risk gaps

1. **Random key generated in submit handler:** sale, purchase, payment, expense, withdrawal, returns, cancellations and damage. Any retry creates a new key.
2. **Implicit random default in domain wrapper:** stock count and day close. UI cannot replay the original key because it never captured it.
3. **Timestamp-generated keys:** product save/archive and variant update/archive. Same-intent re-entry can generate a different key; entity-only replacement is unsafe because separate edits must remain distinct.
4. **Restart gap:** none of the reviewed action screens persist a pending operation intent key across reload/remount before invoking the domain method.
5. **Setup exception:** setup has a request-level key/fingerprint contract; ensure its UI draft/request identity is persisted if setup can be resumed after process death.

## 5. Recommended design contract (not implemented)

- Create one `operationIntentId` at the start of a user-confirmed operation, not inside the retrying submit function.
- Keep it with the exact draft/command snapshot. Reuse it for retries of that unchanged intent.
- Clear/rotate it only after a confirmed local domain result; edits that change the command create a new intent.
- Persist pending intents locally before calling the domain operation so a restart can resume with the same key and payload. Use a narrow, explicit intent record; do not persist sensitive unnecessary UI state.
- Pass the intent ID into domain APIs as the idempotency key. For product and variant edits, replace timestamp-derived identity only after the UI intent lifecycle is wired end-to-end.
- Add focused tests for double-click, rejected/ambiguous call followed by retry, reload before retry, payload change/new intent, and successful completion followed by a genuinely new operation.

## 6. Safety boundary

- F14-19 is a source trace and documentation update only. No runtime code was changed.
- No `src/domain/` edits, SQL/migrations, Supabase calls or database sessions.
- F14-04 remains active; variant update/archive stay fail-closed.
- No master update, merge, Vercel deployment, or changes to the eight stores / ten accounts.
- No tests, lint, typecheck, build or practical verification were run. Phase 14 remains **NOT VERIFIED / HOLD**.
