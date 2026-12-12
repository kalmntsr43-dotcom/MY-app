# Stage 3 migration history audit — 2026-12-11

Scope: read-only comparison of repository commit `3a17d4fb229bd353dd96ac56753262419bcaa6ea` and the approved live project after applying the three Stage 3 migrations in this round. The audit does not repair or overwrite the migration ledger. Never run a bulk migration push based only on this comparison.

## Results

- 86 repository migration files; 94 live ledger rows.
- 84 matching names: 51 matching version IDs, 33 different version IDs.
- 73 common names have stored SQL bodies: 61 byte-for-byte matches, 12 different bodies. Comparison used full repository UTF-8 SQL and the database's stored statement text (newline-joined), not filenames or lengths alone.
- 11 oldest common migrations have empty historical statement arrays; their original deployed SQL is unavailable from the current migration ledger.
- 2 repository-only names; 10 live-only names.
- Exact body identity is not proof of current catalog equivalence: execution order, later migrations and environment-specific state must also be checked.

## Same name, different version (33)

| Migration | Repo version | Live version | Full SQL |
|---|---|---|---|
| add_product_variant_sync_capture_and_snapshots | 202612090003 | 20261208233630 | differs |
| variant_aware_sale_purchase | 202612090004 | 20261208234537 | exact |
| product_variant_sync_create | 202612090005 | 20261208234800 | exact |
| variant_aware_returns | 202612090006 | 20261208235223 | exact |
| variant_aware_credit_returns | 202612090007 | 20261208235243 | exact |
| variant_aware_cancellations | 202612090008 | 20261208235524 | exact |
| variant_aware_damage_and_counts | 202612090009 | 20261208235720 | exact |
| limit_variants_to_piece_units | 202612090010 | 20261209000058 | exact |
| shared_product_attributes | 202612090011 | 20261209001401 | exact |
| product_variant_maintenance | 202612090012 | 20261209003151 | differs |
| category_profitability_snapshots | 202612090013 | 20261209004342 | exact |
| phase1_security_cost_redaction_and_fk_indexes | 20261209130000 | 20261210204329 | exact |
| redact_incremental_sync_costs | 20261209140000 | 20261210204331 | exact |
| redact_costs_from_materialized_snapshots | 20261209150000 | 20261210204333 | exact |
| phase10_security_privilege_closure | 202612100001 | 20261210100136 | exact |
| phase10_snapshot_request_idempotency | 202612100002 | 20261210100140 | exact |
| phase10_cloud_link_rpc | 20261210084721 | 20261210100145 | exact |
| phase15_restaurant_activity | 202612110001 | 20261210222729 | differs |
| phase15_variant_fk_index | 202612110002 | 20261210224041 | differs |
| phase15_variant_maintenance_guard | 202612110003 | 20261210224243 | differs |
| phase15_remaining_fk_indexes | 202612110004 | 20261210225132 | exact |
| revoke_excess_table_privileges | 202612110005 | 20261210230725 | exact |
| phase15_employee_cloud_rpc | 202612110006 | 20261210235725 | exact |
| phase15_employee_cloud_hardening | 202612110007 | 20261211000116 | exact |
| phase2_catalog_barcode_global_uniqueness | 20261211140000 | 20261211132826 | differs |
| allow_variant_addition_after_reconciled_stock | 20261211150000 | 20261211134943 | exact |
| allow_variant_reactivation_after_sale_reversal | 20261211170000 | 20261211150926 | exact |
| stage3_invoice_contract_parity | 20261211171000 | 20261211151047 | exact |
| stage3_sale_cost_credit_parity | 20261211172000 | 20261211151600 | exact |
| stage3_closed_inventory_day | 20261211173000 | 20261211152311 | exact |
| stage3_purchase_cash_guard | 20261211174000 | 20261211152739 | exact |
| stage3_day_close_cash_reconciliation | 20261211175000 | 20261211153046 | exact |
| stage3_negative_purchase_recovery | 20261211176000 | 20261211153135 | exact |

## 12 different bodies — line-diff observations

| Migration | Observed difference; not a declaration of semantic equivalence |
|---|---|
| lock_legacy_tables_and_bootstrap_owner_admin | Repo adds existence guards around legacy table/function privileges for clean rebuild. Historical bootstrap requires special care; never rerun administrator promotion on live users. |
| add_product_variant_sync_capture_and_snapshots | Line wrapping in snapshot insert and response JSON. |
| product_variant_maintenance | Function signatures, conditionals, declarations and update statements reformatted. |
| day_close_sync | Response JSON line wrapping and trailing newline. |
| phase15_restaurant_activity | Trailing blank line. |
| phase15_variant_fk_index | Additional explanatory comments. |
| phase15_variant_maintenance_guard | Additional comments and JSON response formatting. |
| phase15_restaurant_order_schema | SQL formatting and comments. |
| phase15_restaurant_order_rpcs | Function-definition order, formatting and comments differ; compare each effective RPC and grants against later corrections before declaring equivalence. |
| phase15_restaurant_order_fk_indexes | Comments differ. |
| phase18_restaurant_fk_indexes | Additional explanatory comments and blank line. |
| phase2_catalog_barcode_global_uniqueness | Comments and line wrapping of conditions, error raises and trigger definitions. |

## No historical statement text (11)

`202612070001` through `202612070011`: phase9_database_foundation, phase9_role_security, phase9_atomic_sales_rpc, phase9_atomic_purchase_rpc, phase9_atomic_payments_rpc, phase9_expenses_cash_controls, phase9_atomic_sale_returns, phase9_credit_sale_returns, phase9_purchase_returns, phase9_controlled_cancellations, phase10_secure_store_creation_rpc. Recover original deployment evidence from version-controlled history or backups if available; compare effective schema and permissions independently.

## Unmatched names

Repo only:
- `202612080018_product_variants_canonical_foundation`
- `202612090014_phase6_employee_payroll_ledger`

Live only:
- `20261209122133_expiry_lot_sync`
- `20261209122152_foreign_key_supporting_indexes`
- `20261209122157_guard_ledger_managed_catalog_fields`
- `20261209122200_prevent_catalog_tenant_reassignment`
- `20261209122202_protect_purchase_lots_after_inventory_adjustments`
- `20261209122204_inventory_adjustment_variant_product_integrity`
- `20261209122206_inventory_adjustment_lot_sync`
- `20261209122328_revoke_trigger_function_public_execute`
- `20261209122444_optimize_auth_rls_initplan_policies`
- `20261209123050_repair_purchase_expiry_and_lock_definer_grants`

These are not all interchangeable by name. Preserve stored bodies, identify dependency order and later superseding definitions, reproduce in isolated clean database, compare tables/columns/constraints/triggers/functions/privileges/RLS policies and run behavior/concurrency tests. Do not replay data-affecting history or change existing migration IDs until the schema diff and migration plan are verified. The history reconciliation gate remains open. No live test records were inserted, and no deployment occurred.

## 2026-12-11 follow-up

At commit `a5b3d83d`, restored all ten previously live-only migration bodies verbatim under their original versions in the repository. They were already applied on live, so were not executed there again. Clean replay passed. Restored lot-adjustment guards revealed a real mismatch in local reversal policy; fixed local conservative return/cancel protection and regression scenarios at `c85db9f3` / `b4cd979a`. Run `48822236659` passed 49 SQL files / 704 assertions, 605 app tests, concurrency and browser.
Five new Stage 3 applied migrations also matched the stored live SQL bodies exactly. Before the additional carrying ledger: 101 repository migration files and 99 live ledger entries, with no live-only names remaining; two repo-only names remain. Existing historical version/text differences and the 11 unavailable originals still require effective-schema evidence. No migration IDs were modified, and no bulk push was executed.

## 2026-12-11 — final effective schema verification

Fingerprint source: `supabase/diagnostics/stage3_schema_fingerprint.sql`; clean database evidence from final CI run `48825085203`, job `150124011681`, code `3b12beaf`. Live comparison executed read-only after applying the three final migrations; all three stored SQL bodies matched exactly.

| Kind | Clean | Live | Identical fingerprints | Explanation |
|---|---:|---:|---:|---|
| Tables | 50 | 52 | 50 | Two pre-existing inaccessible legacy tables retained |
| Columns | 514 | 528 | 514 | 14 legacy-only columns |
| Constraints | 358 | 360 | 358 | Two legacy primary keys |
| Functions | 96 | 96 | 88 | Eight lexical-token equivalent functions, matching API execution grants |
| Indexes | 248 | 241 | 239 | Nine redundant clean-only employee indexes; two legacy primary-key indexes |
| Policies | 59 | 59 | 59 | Exact |
| Triggers | 49 | 49 | 49 | Exact |

The eight formatting-only function differences were checked by comparing SQL tokens while ignoring whitespace/comments and unquoted identifier case, preserving string/quoted identifier tokens: add_store_owner_membership, apply_day_close_sync_event, archive_product_variant_sync_event, guard_catalog_barcode_uniqueness, is_store_manager_or_owner, post_cash_adjustment, post_expense, update_product_variant_sync_event. Their anon/authenticated EXECUTE privileges matched. The ninth original difference, begin_store_snapshot, was substantive: live had lost durable private request-key tracking due to historical migration order. Fixed by `20261211184000_stage3_snapshot_request_alignment.sql`, preserving materialized cost redaction. Exact final fingerprint matches.

Variant table privilege difference corrected by `20261211183000_stage3_schema_access_alignment.sql`: no direct API insert/update/delete; authenticated safe-column SELECT remains; anonymous read and sensitive value SELECT denied. Its conditional employee index reconciliation adds only if coverage is missing. Read-only FK coverage query returned no missing public FK indexes; redundant clean-only indexes were not manufactured on live. Both legacy tables (`app_access`, `movements`) remain RLS-enabled and inaccessible to anon/authenticated; no deletion.

The effective-schema gate is satisfied for the measured managed Stage 3 scope; historical provenance remains qualified, not falsified: 11 original SQL bodies unavailable, two repo-only names and historical version/body discrepancies. No rewriting migration history or replaying old data-affecting SQL. The fingerprint does not certify unmeasured private/platform settings or all column grants. Security advisor findings remain a project-wide hardening concern. Physical owner device and live release acceptance deferred; automated Stage 3 engineering checks passed.

## 2026-12-12 — Phase 0 read-only comparison

The baseline at `7cdf8aa4` and the first client fix at `5302e168` produced identical results for all 1,410 objects in the clean CI database. Evidence comes from jobs [150757999309](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49013469025/job/150757999309) and [150781389044](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49020703700/job/150781389044). The SQL steps in both jobs completed before the browser failures. The live side used only catalog metadata and the migration ledger in the approved project. No live business rows were sampled.

119 tracked migration files correspond to 117 live names. All live names are accounted for. 69 have the same version, 48 have differing versions. Comparing the trimmed file contents and newline-joined recorded statements with CR line endings normalized gave 94 matching bodies, 12 differing bodies and 11 empty historical arrays. The two names found only in the repository remain `202612080018_product_variants_canonical_foundation` and `202612090014_phase6_employee_payroll_ledger`. This does not establish that either migration should be run. The active schema already contains the variant and payroll objects.

| Public objects | Clean CI | Live | Same identity and digest |
| --- | ---: | ---: | ---: |
| Tables | 50 | 52 | 50 |
| Columns | 516 | 530 | 516 |
| Constraints | 358 | 360 | 358 |
| Functions | 110 | 110 | 105 |
| Indexes | 251 | 244 | 242 |
| Policies | 73 | 73 | 73 |
| Triggers | 52 | 52 | 52 |

Compared sorted (kind, identity, digest) rows from `supabase/diagnostics/stage3_schema_fingerprint.sql`. 1,396 exact matches include the cash opening, change feed, sale, purchase, repayment, refund, cancellation and close functions. The 20 additional live objects are the legacy `app_access` and `movements` tables, their columns, primary keys and indexes. The nine clean-only indexes relate to employee tables.

Inspected the definitions returned by `supabase/diagnostics/stage3_function_drift.sql` for the five differing digests. The SQL tokens and API execution grants agreed for `add_store_owner_membership`, `archive_product_variant_sync_event`, `guard_catalog_barcode_uniqueness`, `is_store_manager_or_owner` and `update_product_variant_sync_event`. Token comparison ignored comments, whitespace and unquoted identifier case, retaining quoted values and operators. Both private Stage 4 payment and expense definitions also matched. This is a comparison of the measured contract on this date. It does not cover all private schemas, platform settings or client data. No schema, CRUD, grant or migration history change was performed on the live project. Recompare before proposing any migration.
