# Phase 6.2 — In-section workflows

## Goal
Make day-to-day operations inside each shop section clearer and safer without changing business rules, persisted data model, or database architecture.

## Implemented
- Products: loading feedback, guarded save/import actions, error feedback on load/archive failure, confirmation before archiving, and cancel closes the editor without saving.
- Purchases: prevent overlapping supplier creation and purchase submission; show a distinct pending state while saving a supplier.
- Inventory: loading feedback, duplicate-action guards for stock counts and damage, disable conflicting actions during a movement, and accessible success announcements.
- Customers and debts: prevent duplicate customer creation/payment submissions, show action-specific pending labels, and format debt statement amounts consistently as YER.
- Cash: prevent overlapping expense/withdrawal/day-close actions and show the operation in progress.
- Returns and invoice cancellation: prevent overlapping operations, provide pending labels, and require confirmation before reversal entries for sale or purchase cancellation.

## Safety boundaries
- No database schema, Supabase policy, credentials, or remote customer data changed.
- No hard deletion introduced; product archive and reversal-based cancellation remain the existing business behavior.
- Existing domain operation functions remain the source of truth for stock, cash, debt, and return calculations.

## Acceptance checks
- Each async action has a single in-flight guard released in its finally block.
- Pending states disable conflicting controls to reduce accidental double taps.
- Success messages use status semantics; errors use alert semantics.
- Destructive or reversal actions require clear confirmation.
- Automated CI must pass on the final phase commit. Real-device visual acceptance remains a separate manual check.
