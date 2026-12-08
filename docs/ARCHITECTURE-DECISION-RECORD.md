# Architecture Decision Record — canonical data and offline strategy

- Status: Accepted as the pre-launch target; implementation pending.
- Date: 2026-12-07
- Scope: Daftar Al Mahall SaaS data architecture.

## Context

The active operational workflows currently persist their records in Dexie/IndexedDB through the local database and domain operations. Supabase is used for authentication, account access, store metadata and membership; the inspected code does not yet prove that sales, purchases, stock, debts, payments, expenses and cash movements are synchronized to Supabase. The local database is therefore the operational write location in the current branch, not yet a synchronized cache of a server-authoritative ledger.

The product is intended to serve multiple shops, support owner administration, and work reliably on mobile devices with intermittent connectivity. Local-only storage cannot meet central multi-device SaaS requirements. A server-only design would be fragile in weak-connectivity areas.

The owner clarified that the app has only just been completed and has not yet onboarded subscribing shops. This permits a clean pre-launch architecture change without carrying permanent legacy compatibility constraints.

## Decision

Target architecture: use Supabase/Postgres as the canonical server-side source of truth and Dexie/IndexedDB as the local cache and offline operation queue. This target is not yet implemented; until the sync and atomic server workflows pass acceptance, Dexie remains the current operational persistence layer.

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
- Current Dexie workflows must be migrated to a server-authoritative repository plus transactional outbox workflow by workflow; do not describe Dexie as cloud-synchronized before verification.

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


## قرار إضافي — هوية السجلات واعتماديات المزامنة (2026-12-08)

- يبقى معرّف Dexie المحلي ثابتاً طوال عمر السجل.
- تحفظ المطابقة بين `storeId + entityType + localId` والمعرّف السحابي في جدول Dexie `syncEntityMappings`؛ يمنع تغيير الربط بعد إنشائه، كما يمنع ربط سجلين محليين بالمعرّف السحابي نفسه ضمن المحل والنوع.
- لا يُعتبر نجاح RPC وحده سبباً لحذف الحدث: يجب أولاً حفظ معرّف النتيجة السحابية وعلاقاتها محلياً، ثم إقرار الحدث.
- أحداث العمليات التابعة (مثل التسديد والمرتجعات والإلغاء) لا تُرسل قبل حل روابط الفاتورة/الدين/الطرف والمنتج من جدول المطابقة.
- أحداث إنشاء المنتجات والعملاء والموردين والتهيئة تسجل محلياً الآن، لكن لا يوجد معالج خادمي موحد لهذه الأحداث بعد.
- لا يبدأ عامل المزامنة حتى تكتمل خريطة الخادم، ومعالجات CRUD/العمليات، وترتيب الاعتماديات، وسياسة تعارض واضحة.
