# Stage 5 — engineering closure (verification pending)
Baseline: 074206ad62de422c79dd37ab15ccd7092224ac53. Stage 4 accepted within tested scope; E18 full offline remains open. E13 remains open from Stage 3. No production deployment or database changes.
- E10: extract live dashboard read model from presentation, scope results by store/role/day/retry, preserve Dexie observation and existing reports. Separate workspace theme hook from compatibility shell. Remove redundant catalog helper re-export; tests import the canonical helper. No engine changes. Other large feature screens remain candidates for incremental decomposition.
- E11: retain DaftarAlMahallMobile.tsx, App.css and AppShell.tsx; explicitly exclude from Tailwind discovery. Extend actual build graph audit to reject legacy inclusion. No lint exclusions. Compare emitted CSS in disposable builds.
- E07/E09: remove one exact duplicate admin style block (retain later cascade); centralize identical compatibility dark colors and brand value. Retain fixed artwork/logo/print colors and other unverified rules. Global CSS cleanup and every-state contrast audit not claimed complete.
- E13: no note field or RPC migration implemented. Still requires end-to-end additive storage, retry, backup, two-device and old-client tests; see Stage 3 report.
- E18: explicit online confirmation and same-key retry tested in Stage 4. Full offline restaurant orders/settlement/conflict resolution not implemented.
- Add previously omitted debt double-click browser test to required CI. Manual phone, iOS/Android, printer hardware, full visual review, production schema parity and deployment remain deferred. 
- No weakening of lint rules, permission/financial checks or production data access. Final CI results must be recorded on exact master commit.

## Final audit register (scope, not a claim of passed final CI)
| ID | Status / evidence required |
|---|---|
| E01 | Gateway before summary; browser navigation. |
| E02 | Actual cash close target and existing guarded close operation. |
| E03 | Prominent daily operations; role-filtered shortcuts. |
| E04 | Live local read model extracted; scope isolation and existing report calculation retained. |
| E05 | Non-data ledger art; no misleading trend. |
| E06 | Shared low/out/attention classifier; inventory filter. |
| E07 | Duplicate admin block removed; other cascade rules remain to audit. |
| E08 | Targeted orange/amber sources removed; old retained source excluded from CSS discovery, not deleted. |
| E09 | Compatibility colors centralized; fixed artwork and remaining rules require review. |
| E10 | Dashboard/theme responsibilities separated; other large screens remain. |
| E11 | Retained legacy files excluded from live graph and utility discovery; enforced at CI build. |
| E12 | Shared navigation registry; existing domain guards. |
| E13 | OPEN: note persistence, RPC, migration, sync and backup not implemented. |
| E14 | Inline contact creation; existing contact operations. |
| E15 | Neutral debt labels; original ledger classification retained. |
| E16 | Statement terminology; original references preserved. |
| E17 | Existing debtor/creditor party types; no new financial party type. |
| E18 | PARTIAL: manual same-key online retry; complete offline order/settlement not supported. |
| E19 | Activity/role navigation ordering. |
| E20 | Dynamic mobile columns. |
| E21 | Shared per-store, per-device report details preference. |
| E22 | Consistent operation labels. |
| E23 | Eight presentation profiles; existing product options, roles and activity paths. |

First CI run found one static retry assertion referencing the old dashboard source. The assertion now checks the extracted hook, its use by the screen, and the actual retry callback. No expectation removed. Final status requires the full quality workflow on the new commit.
