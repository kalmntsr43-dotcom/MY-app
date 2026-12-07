# Phase 3.3 — Mobile screen hierarchy

Date: 2026-12-07
Branch: `development/yer-only-greenfield`

## Implemented

- Added consistent, compact page-introduction headers to debts, inventory, expenses, invoices/suppliers, reports, and settings.
- Inventory header shows real item and low-stock counts.
- Debts header shows real customer count and owner-only receivables; cashier sees a neutral hidden value rather than a financial total.
- Explanatory copy clarifies the purpose of each area and reduces reliance on dense section titles.
- Invoice/supplier switcher now wraps on narrow screens and uses flexible, minimum-height touch targets.
- Existing functional forms, financial calculations, and permission checks were not rewritten.

## Verification

- CI checks automated tests and production build.
- Physical device and narrow viewport review remains scheduled for Phase 3.5.
