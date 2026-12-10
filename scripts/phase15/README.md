# Phase 15 — runtime identity, RLS, RPC and Storage checks

These scripts are a test harness, not production migrations. They must run only
against the ephemeral local database created by
.github/workflows/phase14-15-isolated-verification.yml.

## Synthetic identities

The workflow creates seven local Auth users through the local Supabase Auth
admin endpoint, then clones the migrated local database to a separate database
named phase14_test_ci. No production URL, key, account, or merchant record is
used.

| Identity | Fixture state | Expected access |
|---|---|---|
| Owner | Active owner membership | Store management, catalog write, store membership administration |
| Manager | Active manager membership | Store management and catalog write; cannot manage memberships |
| Cashier | Active cashier membership | Read operational/catalog data; no purchase/catalog write |
| App admin | Active app_admin row; no store membership | App-admin RPCs only; no implicit store visibility |
| Suspended | Suspended store membership | No tenant access |
| Blocked | Active membership but blocked account | Account gate denies tenant access |
| Non-member | No membership | No tenant access |

## Execution

The workflow prepares synthetic store, product, operation-request, audit-log,
and private-storage-object fixtures, then runs:

- inspect-authorization-surface.sql and role-matrix-assertions.sql as
  read-only catalog inventories.
- assert-runtime-identity.sql once per identity using a distinct
  authenticated database role context and that user's auth.uid() claims.
- post_purchase authorization checks that distinguish owner/manager,
  cashier, and non-member rejection branches.
- Tenant row visibility and write checks for products, store memberships,
  operation requests, and audit logs.
- Private Storage object visibility/upload-denial checks.

The matrix runs inside transactions and rolls back probe writes.

## Storage limitation discovered in source review

The current migration set does not define application-specific policies on
storage.objects, nor does it provision an app bucket. The runtime harness
therefore verifies the private test object is not visible and cannot be
uploaded by the tested authenticated identities. This is a deny-by-default
security check, not proof of a working tenant-scoped upload/download feature.
If the product requires user-managed object storage, add a separately reviewed
tenant/path-scoped bucket and policies, then extend this matrix to test positive
owner/manager access and negative cross-tenant/cashier access before launch.

## Important interpretation

A passing matrix proves only the tested identity contexts, tables, RPC branch,
and private test object. It does not certify every public RPC overload or every
possible object path. The read-only role inventory must still be reviewed for
unclassified functions and effective grants. Employee cloud sync and product
variant update/archive CAS remain separate Phase 14 release gates.
