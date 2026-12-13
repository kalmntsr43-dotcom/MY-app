# Stage 5 — engineering closure (verification pending)
Baseline: 074206ad62de422c79dd37ab15ccd7092224ac53. Stage 4 accepted within tested scope; E18 full offline remains open. E13 remains open from Stage 3. No production deployment or database changes.
- E10: extract live dashboard read model from presentation, scope results by store/role/day/retry, preserve Dexie observation and existing reports. Separate workspace theme hook from compatibility shell. Remove redundant catalog helper re-export; tests import the canonical helper. No engine changes. Other large feature screens remain candidates for incremental decomposition.
- E11: retain DaftarAlMahallMobile.tsx, App.css and AppShell.tsx; explicitly exclude from Tailwind discovery. Extend actual build graph audit to reject legacy inclusion. No lint exclusions. Compare emitted CSS in disposable builds.
- E07/E09: remove one exact duplicate admin style block (retain later cascade); centralize identical compatibility dark colors and brand value. Retain fixed artwork/logo/print colors and other unverified rules. Global CSS cleanup and every-state contrast audit not claimed complete.
- E13: no note field or RPC migration implemented. Still requires end-to-end additive storage, retry, backup, two-device and old-client tests; see Stage 3 report.
- E18: explicit online confirmation and same-key retry tested in Stage 4. Full offline restaurant orders/settlement/conflict resolution not implemented.
- Add previously omitted debt double-click browser test to required CI. Manual phone, iOS/Android, printer hardware, full visual review, production schema parity and deployment remain deferred. 
- No weakening of lint rules, permission/financial checks or production data access. Final CI results must be recorded on exact master commit.
