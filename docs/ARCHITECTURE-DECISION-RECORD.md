# Architecture Decision Record — canonical data and offline strategy

- Status: Accepted as the pre-launch target; implementation pending.
- Date: 2026-12-07
- Scope: Daftar Al Mahall SaaS data architecture.

## Context

The active UI currently writes shop data mainly to localStorage. A normalized Dexie database and repository exist but are not wired into the active UI. Supabase is used for device/app access checks, but no inspected evidence proves it is the canonical store for shop transactions or that tenant RLS is complete.

The product is intended to serve multiple shops, support owner administration, and work reliably on mobile devices with intermittent connectivity. Local-only storage cannot meet central multi-device SaaS requirements. A server-only design would be fragile in weak-connectivity areas.

The owner clarified that the app has only just been completed and has not yet onboarded subscribing shops. This permits a clean pre-launch architecture change without carrying permanent legacy compatibility constraints.

## Decision

Use Supabase/Postgres as the canonical server-side source of truth and Dexie/IndexedDB as the local cache and offline operation queue.

All financial and inventory mutations must be performed atomically by trusted server-side operations. RLS and server authorization must enforce tenant boundaries. Client-provided store IDs, totals, balances, roles or access flags are not trusted authorization facts.

The shared domain layer supplies consistent validation and invariants, but server-side enforcement is authoritative.

## Additional product decision — currency

The application supports Yemeni rials only (`YER`, displayed as `ر.ي`). All new commercial operations, stored monetary values, invoices, reports and exports use integer YER amounts. There is no SAR mode, exchange-rate conversion or multi-currency accounting in the target product. The owner confirmed there are no subscribers or customer-owned production records. The pre-launch application is being rebuilt as YER-only; legacy local demo data is intentionally not loaded, and no SAR archive or conversion subsystem is required.

## Consequences

Positive:
- Central multi-device data and recovery.
- One canonical accounting history.
- Strong tenant isolation when RLS and server operations are correctly implemented.
- Local cache supports fast UI and planned offline workflows.

Costs and risks:
- Requires reviewed schema, policies, migrations and server transaction functions.
- Requires explicit offline queue, idempotency and conflict semantics.
- Requires robust connectivity/error states and backup/restore operations.
- Existing localStorage UI must be migrated workflow by workflow.

## Non-goals

- Do not perform a production reset or deployment as part of this decision.
- Do not claim Supabase security or offline behavior until tested.
- Do not place service-role secrets in client code.
- Do not use Dexie and Supabase as competing write authorities.
- Do not preserve legacy localStorage forever solely for hypothetical existing subscribers.

## Implementation gates

1. Inspect the actual Supabase schema and RLS without exposing secrets.
2. Implement and test atomic server operations in an isolated development environment.
3. Integrate the active UI through one repository contract.
4. Add Dexie cache/outbox and test offline/reconnect behavior.
5. Pass tenant isolation, accounting, backup/restore and end-to-end acceptance.
6. Only then approve production cutover.
