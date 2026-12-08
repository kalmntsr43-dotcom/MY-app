# Phase 10.5 — repeated product lines and server RPC compatibility

Date: 2026-12-08

## Scope

This phase verifies the local behavior that must be preserved before changing the server-side sale and purchase RPC contracts. It does not enable cloud synchronization and does not apply SQL to Supabase.

## Verified local behavior

- A sale can contain multiple lines for the same product, including different entered quantities and unit prices.
- The local sale operation groups lines by product, calculates the combined stock quantity, and checks available stock against that combined quantity before mutating stock.
- Each persisted sale line receives its own stable `lineId`.
- Stock movements remain one per persisted sale line, while the product stock balance is reduced by the combined quantity.
- The sync outbox payload carries the persisted sale lines, including their line IDs.

A regression test was added to `src/domain/operations.test.ts` to cover two lines for the same product with different prices. It verifies distinct line IDs, two line-level stock movements, the single combined stock reduction, and the outbox payload.

## Server-side blockers confirmed in existing migrations

The current `post_sale` and `post_purchase` RPC definitions reject repeated product IDs before writing invoice lines. This is incompatible with the local POS behavior.

The sale RPC also checks available stock inside its line-processing loop. Simply removing the duplicate-product rejection would be unsafe: repeated lines could each pass against the same starting stock unless the RPC validates the aggregate quantity per product under a product row lock before applying any stock change.

The existing return RPCs identify source invoice lines by server-side line UUID. Local return inputs currently identify products and quantities rather than a unique source line. When one product appears on multiple invoice lines with different units or prices, a product-only return cannot safely infer which source line was returned. It must not be mapped arbitrarily.

## Required shape of a future append-only RPC migration

1. Accept a client-generated `line_id` for every sale and purchase line.
2. Persist that UUID as the server invoice-line primary key, with store/invoice ownership checks.
3. Reject duplicate line IDs, but allow repeated product IDs.
4. Lock all referenced products in stable ID order.
5. Aggregate requested stock quantity by product and validate the aggregate against available stock before any stock mutation.
6. Apply stock and accounting changes atomically, retaining the existing idempotency request hash behavior.
7. Return or expose the resulting server IDs only from the same trusted operation RPC; do not allow clients to write arbitrary entity mappings.
8. Update return creation so each returned quantity points to a specific original line ID. For legacy local invoices without line IDs, require a safe explicit allocation or keep them local until reconciled.

## Additional settlement compatibility gates

- Sale returns must preserve the local rule: reduce the customer's outstanding debt first, then refund any remaining amount in cash.
- Credit sale returns must reject a return whose value exceeds the remaining eligible customer debt.
- Purchase returns must preserve the local rule: reduce supplier debt first, then receive any remaining amount in cash. This requires mixed settlement, not a single `cash` or `credit` mode.
- Returned quantities must be capped against the cumulative quantity already returned for each exact source line.

## Decision

Do not create the upload worker yet. Do not remove the duplicate-product checks from existing SQL migrations. Do not activate any RPC based on partially compatible payloads.

The next safe implementation step is an append-only migration that updates the sale and purchase RPC contracts together with the line identity and aggregate-stock safeguards, followed by isolated PostgreSQL integration tests. Return RPC changes should follow only after the local return model carries unambiguous source line identity and settlement allocations.

## Environment boundary

All findings and code changes in this phase are in Git only. No Supabase migration was executed, no live database was modified, no production deployment was made, and PR #4 remains unmerged.
