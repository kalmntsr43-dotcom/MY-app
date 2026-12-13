# Stage 2 — semantic visual identity (E05, E07, E08, E09)
Baseline: 335661acdc03b3e44696aada87db0daef6ffeddb. Presentation-only changes.
- Replace legacy orange/amber utility sources with semantic accent and violet notice tokens. Preserve severity, labels and control contrast. Use shared dynamic surface/ink/action tokens in active screens; fixed decorative/print colors and legacy non-warm palette remain intentionally distinct.
- Keep the four palette preferences, RTL, the local Alexandria and Vazirmatn faces, and the phone/desktop mode. Source swatches use the same palette tokens.
- Replace decorative upward trend with a non-data ledger mark; retain financial data and real charts. Distinct shortcut shapes and operation icon tones; use 160ms touch, 180ms transition, 4s visible-only art, and reduced-motion guards.
- Remove obsolete warm-color override rules and redundant migrated utility rules. Do not delete legacy component or generic styles without evidence. Remaining screen-level CSS and fixed illustration/print values require further audit if complete global migration is demanded.
- Regression tests cover old warm utilities, shared tokens, visible-only art, eight palette/theme contrast pairs and the four card shapes. Run existing isolated CI; no production deployment or data writes.

Initial CI on 0b6007e813f2: scanner layout assertion referenced migrated color class; theme probe read transient CSS transition. Keep layout assertion and compare all eight rendered target colors with transitions disabled only on the test probe.
