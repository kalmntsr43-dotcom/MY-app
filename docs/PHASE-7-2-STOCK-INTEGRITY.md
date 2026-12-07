# Phase 7.2 — Stock accuracy and inventory movements

Status: implementation and automated verification completed on the development branch.

## Scope completed

- Sale and purchase returns validate source invoice ownership/status, aggregate repeated product lines, cap cumulative returned quantities at the original invoiced quantity, and write inventory movements with references to the return record.
- Sale returns reject unsupported refund modes and reject inconsistent current stock quantity/value before changing inventory.
- Purchase returns remove the proportional current carrying value from weighted-average stock and keep the commercial refund amount tied to the original purchase invoice allocation.
- Damage records validate quantities and stock valuation, calculate known-stock damage from carrying value, and use the last known cost for permitted excess/negative-stock handling.
- Stock counts validate the physical quantity and current valuation, reconcile positive and negative differences, value newly counted units using the current average or last known cost, and preserve an auditable count movement.
- Purchase cancellation now reverses the current proportional weighted-average carrying value of the removed units. It does not subtract the historical invoice line total from a stock pool whose average cost may have changed after later purchases or sales.
- Sale cancellation restores the cost carried by the original sale lines and records a reversing movement.
- Piece/carton and gram/kilogram conversions are tested across stock operations; stock is stored in pieces or grams.
- Inventory movements retain the source reference and signed quantity/cost impacts.

## Important accounting boundaries

- Opening stock may predate the movement ledger. Therefore, a sum of all stock movements is not assumed to equal current stock unless a valid opening baseline exists.
- Purchase-return refund value and inventory carrying value are different concepts under weighted-average costing. The return movement records the carrying value removed; the supplier/cash adjustment follows the invoice return amount.
- Negative stock is permitted only when the store setting allows it. Such stock has no positive carrying value; later physical counts value only the units actually counted.
- Local IndexedDB transactions and automated tests do not replace the future server-side atomic implementation. The same validations and invariants must be enforced in trusted server operations during the database phase.

## Verification

The CI run for the phase's final code commit completed successfully:
- Dependency installation: success
- Automated test suite: success
- Production bundle build: success

Final code commit at the time of this document: `3d6a146c90ba79ff03478936fe723a237967610c`.

Real Android device, barcode reader, and printer acceptance tests remain separate from this domain-level phase.
