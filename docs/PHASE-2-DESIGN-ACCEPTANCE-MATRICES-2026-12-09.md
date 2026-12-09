# Phase 2 — Role, interaction and visual acceptance matrices

This document supplements PHASE-2-DESIGN-BLUEPRINT-2026-12-09.md. It is a design contract only; it does not implement permissions or alter persisted data.

## A. Navigation by role — proposed default

| Area | Owner | Manager | Cashier default | Cashier configurable |
|---|---|---|---|---|
| Home | Full summary | Operational summary | Sales-focused home | Show selected operational tiles |
| Quick sale | Yes | Yes | Yes | Always |
| Product list | Full | Yes | Search/select only | Yes |
| Product cost / stock value | Yes | Explicit grant | No | No by default |
| Product create/edit/archive | Yes | Optional | No | No by default |
| Purchases / suppliers | Yes | Optional | No | No by default |
| Stock count / damage | Yes | Optional | No | Explicit grant |
| Customer list | Yes | Yes | Search/select | Optional |
| Customer debt details | Full | Configurable | No by default | Optional limited view |
| Take debt payment | Yes | Yes | Optional | Explicit grant |
| Debt reminder preparation | Yes | Yes | Optional | Explicit grant |
| Cash / expenses | Full | Configurable | No by default | Explicit grant and limits |
| Cash close / shift close | Full | Configurable | Shift close only | Explicit grant |
| Returns / cancellations | Yes | Configurable | Request approval | Explicit grant / approval |
| Reports / profit / margins | Full | Configurable | No | Never expose cost/profit without owner authorization |
| Shop settings | Yes | Limited subset | No | No |
| Staff and permissions | Yes | Optional manager delegation | No | No |
| Backup / restore | Yes | No by default | No | No |
| Account / subscription | Account owner | No | No | No |
| Application administration | App administrator only | No | No | No |

### Important permission dimensions
Permissions are per action, not just per page:
- view, create, edit, archive, reverse/cancel, export, print, approve.
- cash sale, credit sale, discount, custom price, negative stock override, refund, expense, withdrawal, cash close.
- access to sensitive fields is separate from access to a screen.
- owner approval can be required for an exceptional operation without granting permanent permission.
- default cashier profile is deliberately narrow.

## B. Screen-by-screen action inventory

### Workspace shell
- Change current store (only if user has access to more than one).
- Open home, sale, products, all other sections.
- View connection/sync state and open its explanation.
- Open notification center.
- Open profile, switch mode, lock current session, sign out.
- Mobile menu open/close; active section indication; back navigation.
- No duplicate settings shortcut if settings already prominent in navigation.

### Home
- Start new sale.
- Add product.
- Record purchase.
- Collect customer debt.
- Record expense.
- Open low-stock list.
- Open expiry alerts.
- Open overdue debts.
- Open recent transaction details.
- Open day close.
- Open sync issue details when applicable.
- Dismiss only dismissible notices; persistent warnings remain until resolved.

### Quick sale
- Search by product name, internal code, barcode.
- Scan with camera; choose hardware scanner instructions if connected.
- Clear search; show no-results and unknown-barcode actions.
- Select product; choose variant; choose sale unit.
- Increase/decrease/edit quantity; remove line.
- Add another item; open cart; close cart.
- Apply/remove discount; ask approval if above limit.
- Choose customer only when needed; create customer when authorized.
- Select cash / credit / partial payment.
- Enter amount received; show remaining amount/change.
- Suspend cart with optional label; browse suspended carts; resume; delete suspended cart with confirmation.
- Clear cart with confirmation.
- Review total and finalize.
- Print receipt; download PDF; open share sheet; copy invoice summary.
- Start next sale.
- Handle duplicate click, failure, stock change, offline state, conflict and retry.

### Products
- Search/filter/sort; clear filters.
- Add product; edit; archive; restore if supported.
- Add/edit/archive variant.
- Generate or scan barcode; detect duplicate.
- Set unit, carton conversion, weight basis, prices and opening stock.
- Set low-stock threshold and expiry tracking.
- Import CSV: download template, upload, map columns, preview errors, import valid rows, download rejected rows.
- Export list if permitted.
- Open product history.
- No destructive delete of products with ledger history.

### Purchases
- Search/filter purchases; create new.
- Add/edit/remove line in draft.
- Select/create supplier.
- Set quantity/unit/unit cost/expiry and optional lot.
- Set paid now/credit/partial settlement.
- Review stock and cash/debt effect.
- Confirm purchase; view details; print.
- Record supplier payment.
- Start purchase return/cancel through dedicated workflow.
- Draft exit warning if unsaved.

### Inventory
- Search/filter products by stock status/category/expiry.
- Open movement history.
- Start count for all/category/selected items.
- Enter counted quantity; show expected vs actual and variance.
- Save draft; review; approve count.
- Record damaged goods with reason.
- Review expiry lots and low-stock alerts.
- Export/print count sheet if supported.

### Debts and customers
- Switch customer/supplier ledger.
- Search and open party profile.
- Add/edit/archive customer or supplier.
- View statement and filter dates.
- Record payment; allocate to open balances.
- Print/share payment receipt.
- Prepare reminder; preview; choose WhatsApp/SMS/copy.
- View aging buckets and overdue balances.
- No automatic send claim unless an actual messaging integration is enabled.

### Cash and expenses
- View expected cash and movement list.
- Filter movements by type/date.
- Add expense category/amount/note.
- Record owner withdrawal separately.
- Record cash deposit/opening balance only if approved in domain design.
- Start/continue/close shift.
- Count actual cash; show difference; add note; submit close.
- View previous close and print.
- Reopen close only with permission, reason and audit entry.

### Returns and cancellations
- Search invoice; select eligible line and quantity.
- Show prior returned quantity and remaining eligible quantity.
- Select refund/credit mode where allowed.
- Choose reason and note.
- Preview inventory/cash/debt effect.
- Confirm with permission/approval.
- View return/cancellation history and audit.

### Reports
- Select period and custom date range.
- Switch report category.
- Drill into transaction list.
- Export/print only with permission.
- Explain estimate vs final values and missing cost data.
- No sensitive report tiles for cashier.

### Settings
- Open each settings group and return to settings index.
- Edit and save; cancel; reset to default with confirmation.
- Preview invoice and reminder before save.
- Manage staff and permission profiles.
- Manage PIN/session controls via secure workflow, not browser-only storage.
- Configure sale, stock, receipt, reminder, cash, appearance, backup, devices, account and help.
- Show unsaved changes warning.
- Show last saved status, not silent saves for critical settings.

## C. Global visual acceptance criteria

- Every page has one clear page title, one sentence explaining its purpose, and one dominant action.
- Page title and action are visible without scrolling on common Android screen sizes.
- Main content begins within a consistent 16–24px vertical rhythm.
- No more than 2–3 primary metric cards visible in one row on mobile.
- Search fields remain easy to reach on long lists.
- Primary buttons use one consistent style; destructive actions are visually distinct and require confirmation.
- Forms are grouped by task, not by database table.
- Advanced fields are collapsed or placed in a secondary section.
- Empty states explain what the user can do next.
- Error states preserve typed values and provide a retry or recovery action.
- Success feedback names the completed action and relevant record.
- No raw stack traces, SQL messages, or internal identifiers shown to shop users.
- No unexplained English labels in Arabic workflows.
- RTL is correct for arrows, breadcrumbs, amounts, phone numbers, dates, and dialogs.
- All controls have visible focus, accessible names, and minimum 44px touch targets.
- Avoid excessive cards, gradients, borders, badges and shadows.
- Responsive review at 360px, 390px, 430px, tablet width, 1280px desktop and 1440px desktop.
- Test Android keyboard behavior and sticky bottom navigation; ensure the keyboard does not cover submit or checkout controls.

## D. Arabic terminology — initial glossary

| Preferred label | Avoid / clarify |
|---|---|
| البيع السريع | Quick / نقطة البيع إن كان المصطلح مربكاً |
| فاتورة بيع | طلب / عملية عند عرض مستند البيع |
| آجل | دين فقط إذا كان السياق واضحاً |
| المدفوع | النقد المستلم |
| المتبقي | الرصيد المستحق |
| الصندوق | لا تخلطه بالمبيعات |
| صافي حركة الصندوق | لا تسمه ربحاً |
| تكلفة البضاعة المباعة | للمالك/المخول فقط |
| الربح التقديري | لا تعرضه كربح نهائي |
| جرد المخزون | لا تخلطه بتعديل كمية عادي |
| مرتجع بيع | منفصل عن إلغاء فاتورة |
| سحب شخصي | منفصل عن مصروف المحل |
| تعليق السلة | بدلاً من حفظ مؤقت غير مفهوم |
| استرجاع السلة | استعادة سلة معلقة |
| المزامنة | وضّح «بانتظار الإرسال» أو «تم التحديث» |

## E. Sign-off checklist

- [ ] Owner confirms navigation map.
- [ ] Owner confirms cashier default and each optional cashier permission.
- [ ] Owner confirms what manager can do.
- [ ] Owner confirms whether shift close and day close are separate.
- [ ] Owner confirms receipt paper formats and content.
- [ ] Owner confirms reminder templates and actual channels.
- [ ] Owner confirms product attributes by activity.
- [ ] Owner confirms offline-visible actions and warning language.
- [ ] Owner confirms all settings groups and which are launch-critical.
- [ ] Each screen has loading, empty, error, permission-denied and success states.
- [ ] Visual pass completed on phone, tablet and desktop.
- [ ] No database or sync contract is frozen until the above decisions are approved.
