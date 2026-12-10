# F14-55 — Phase 10 live function-body and privilege parity audit

**Status: READ-ONLY LIVE CATALOG / FUNCTION AUDIT — NO DATABASE WRITES.**  
**Branch:** `feature/phase-14-financial-stock-concurrency-2026-12-10`  
**Precondition HEAD:** `1a02193299c12bec698c843a7bf1740426693ec3`  
**Master baseline:** `6fb9c4a05ec6709485b6fbd39ad181248fc30252`  
**Live project:** `yazhaltlreodwbyeclus`, PostgreSQL 17.12.

## 1. Executive result

F14-55 compared the current live PostgreSQL function definitions with the current Phase 14 Git sources for the five key Phase 10 RPC functions. Their function bodies match after whitespace/comment normalization:

1. `public.create_store_for_current_user`;
2. `private.link_pending_store_for_current_user_impl`;
3. `public.link_pending_store_for_current_user`;
4. `public.begin_store_snapshot`;
5. `public.finish_store_snapshot`.

This is semantic body-text parity for those five functions, not byte-for-byte proof of the historical migration files. It materially supports the current Git source for the live Phase 10 behavior, despite the version timestamp differences recorded in F14-54.

The live ACL state also matches the intended boundary for these five functions and the seven variant-related privileged function names covered by Phase 10 security closure:
- `anon`: EXECUTE = false;
- `PUBLIC`: EXECUTE = false;
- `authenticated`: EXECUTE = true.

The public link entry point is SECURITY INVOKER; its implementation is in the non-exposed `private` schema and is SECURITY DEFINER. Snapshot request state is held in `phase10_private.store_snapshot_requests`, with RLS enabled.

**Important P1 remains:** the live `begin_store_snapshot` body matches the Git source, but both omit `productVariant` from the snapshot entity union. The variant snapshot gap is therefore present in the current live function, not merely a source-only concern.

## 2. Function body comparison

The live definitions were retrieved using PostgreSQL `pg_get_functiondef`. Source function bodies were extracted from the current branch migration files and normalized by:
- converting text to lowercase;
- removing SQL line comments;
- collapsing whitespace;
- normalizing whitespace around punctuation.

| Live function | Git source | Body match after normalization |
|---|---|---|
| `public.create_store_for_current_user` | `20261210084721_phase10_cloud_link_rpc.sql` | Match |
| `private.link_pending_store_for_current_user_impl` | `20261210084721_phase10_cloud_link_rpc.sql` | Match |
| `public.link_pending_store_for_current_user` | `20261210084721_phase10_cloud_link_rpc.sql` | Match |
| `public.begin_store_snapshot` | `202612100002_phase10_snapshot_request_idempotency.sql` | Match |
| `public.finish_store_snapshot` | `202612100002_phase10_snapshot_request_idempotency.sql` | Match |

The comparison includes the full function body for each selected definition. It does not compare migration transaction wrappers, DDL surrounding the functions, historical file bytes, comments outside the function body, or the exact timestamped artifact that was applied.

## 3. Function security attributes and ACLs

For the five functions above, the live catalog reports:
- owner `postgres`;
- `SECURITY DEFINER` for the two snapshot functions, legacy store-creation function, and private link implementation;
- `SECURITY INVOKER` for `public.link_pending_store_for_current_user`;
- function `search_path` matches the intended source settings;
- no EXECUTE for anon or PUBLIC; authenticated EXECUTE remains available.

This confirms the public PostgREST link wrapper does not itself execute as SECURITY DEFINER. The privileged implementation is isolated in `private` and checks `auth.uid()`, account access, request identity, store association, owner membership, and protocol version in its body.

The current catalog also contains both private request tables:
- `private.store_link_requests`;
- `phase10_private.store_snapshot_requests`.

Both are in non-public schemas and report RLS enabled. Their inspected columns, keys, and status constraints correspond to the source contracts.

## 4. Variant privileged-function ACL closure

The live catalog returned nine function definitions across seven function names because damage and stock-count RPCs each have an overload with lot-allocation arguments.

| Function name | Live overload count | anon | authenticated | PUBLIC |
|---|---:|---:|---:|---:|
| `apply_inventory_damage_variant_sync_event` | 2 | Denied | Allowed | Denied |
| `apply_product_variant_sync_event` | 1 | Denied | Allowed | Denied |
| `apply_stock_count_variant_sync_event` | 2 | Denied | Allowed | Denied |
| `archive_product_variant_sync_event` | 1 | Denied | Allowed | Denied |
| `post_inventory_damage_variant` | 1 | Denied | Allowed | Denied |
| `post_stock_count_variant` | 1 | Denied | Allowed | Denied |
| `update_product_variant_sync_event` | 1 | Denied | Allowed | Denied |

All nine definitions are SECURITY DEFINER, and all nine report owner `postgres`. Their current effective ACLs are consistent with the Phase 10 security-closure intent: authenticated callers can use the intended RPCs, while anon and PUBLIC cannot execute them.

This verifies current function ACL state; it does not replace the full privilege audit across every schema/function or prove older deployed clients use the supported RPC paths.

## 5. Confirmed live snapshot omission

The live `public.begin_store_snapshot(uuid,text)` definition matches the current Git source body. Its entity union includes the existing store, product, customer, supplier, cash, sales, purchases, debt, payment, inventory, returns, day-close, suspended-cart, and mapping entities.

It does **not** include:
- `productVariant`;
- any employee entity;
- `operationReceipt`;
- `serverAuditLog`.

The omission of `productVariant` is especially important because an earlier variant migration added it to snapshot capture, but the later Phase 10 snapshot replacement omitted it. The current live body confirms the effective function has the omission.

Consequences:
- new-device snapshot hydration can omit variant rows;
- variant-linked sales, purchases, counts, damages, or returns may not have complete variant identity reconstruction;
- a store with variants cannot be considered a complete portable cloud baseline from this snapshot contract.

Do not manually edit the function or run an ad hoc SQL patch. Correct it through a separately reviewed forward migration after the migration source/version reconciliation and feed/snapshot parity design are approved.

## 6. Phase 10 source-to-live evidence boundary

F14-54 established that the live ledger uses these Phase 10 versions:
- `20261210100136 phase10_security_privilege_closure`;
- `20261210100140 phase10_snapshot_request_idempotency`;
- `20261210100145 phase10_cloud_link_rpc`.

Current Git files use different version timestamps. F14-55 establishes normalized function-body parity for the five selected RPCs and expected current ACLs for the listed variant functions. It does not establish a byte-for-byte match of the three complete historical migration files, nor does it recover their original applied SQL checksums.

Therefore:
- current live function behavior is strongly supported by current Git source for these selected functions;
- the migration timestamp mismatch remains a historical identity/provenance issue;
- the productVariant snapshot omission remains a real live functional gap;
- the 11 other production-ledger migrations and their full body equivalence remain governed by F14-54.

## 7. Required next actions

1. Keep the current migration ledger untouched.
2. Design a forward-only snapshot correction that adds `productVariant` and validates exact feed/snapshot parity.
3. Preserve the current SECURITY INVOKER public wrapper and private SECURITY DEFINER implementation boundary.
4. Keep all variant RPC EXECUTE grants limited to authenticated and maintain anon/PUBLIC denial.
5. Add isolated tests for snapshot completeness, function ACLs, store authorization, idempotent link replay, and concurrent request identity.
6. Reconcile the three Phase 10 version timestamps with authoritative migration artifacts if exact historical provenance is required.
7. Do not activate portable relink until variant snapshot completeness and all F14-47/F14-48 acceptance gates are proven.

## 8. Explicit non-claims and scope

This is a read-only live catalog and source comparison. No SQL write, DDL, migration application, data mutation, reset, project setting change, or deployment occurred. No source code, migration file, `src/domain/`, `src/data/db.ts`, store/account data, `master`, or Vercel was changed. No tests, lint, typecheck, build, browser, IndexedDB, or device execution was performed.

F14-04 remains unchanged. Portable relink remains disabled. Phase 14 remains **NOT VERIFIED / HOLD**.

**Disposition: F14-55 PHASE 10 LIVE FUNCTION / ACL PARITY RECORDED — PRODUCT VARIANT SNAPSHOT P1 STILL OPEN.**
