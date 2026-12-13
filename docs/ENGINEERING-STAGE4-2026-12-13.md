# Stage 4 — engineering durability and performance (in progress)

Approved Stage 3 base: `15d36af39f0ac8997a32a646db5aaa62a75b55f2` (85/100).
Scope: master only, no deployment, production data, domain calculation, financial settlement, authorization policy or manual-device acceptance changes. Manual acceptance stays 0/10.

## Evidence and decisions

- Baseline run [3407](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49116075999) added the benchmark without altering application source. 60/60 within 200 ms; median 47.3 ms, p95 48.4 ms, maximum 57.1 ms. Two viewport widths (390 and 1440 px), ten interactions, three repetitions. Measures click-to-visible-DOM and next rendering opportunity in isolated Chromium; not physical-device INP, cold start, full animation or production network timing.
- Run [3410](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49116634980) passed all three jobs. 925 unit tests, 72 lint warnings, zero lint errors. 60/60 within 200 ms; median 46.6, p95 54.5, maximum 57.1 ms. Benchmark now requires at least 57/60 within 200 ms.
- Run [3413](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49117196422) at `81cd8d12a0b33fb4239f12373304bdeeec615770`: validation and browser jobs succeeded; 925 unit tests, 59 warnings, zero errors; 60/60 within 200 ms, median 47.1, p95 51.9, maximum 54.9 ms. At documentation time integration was not yet confirmed. 52 visual captures, 2226 general contrast checks and 120 palette checks passed. Do not infer a speedup from small CI timing variations.
- Lint trajectory: 83 → 79 → 73 → 72 → 75 → 59. Intermediate 3411 exposed four outdated source-shape assertions; these were updated to preserve error and stale-result contracts, not removed. Debt read refactor produced additional compiler warnings and was reverted in isolation, retaining request-scoped recovery.
- E07/E09: removed only confirmed duplicate report and retail theme token declarations. Do not delete other CSS without evidence that cascade, state variants, light/dark palettes and visual behavior are equivalent.
- E10: extracted report snapshot reading, shared request-scoped recovery readiness, grouped inventory categories in one pass, memoized equivalent derived values, separated explicit refresh from initial read, avoided redundant employee selection loads, initialized scoped form/preferences state, centralized identical print HTML escaping. No domain arithmetic changes.
- Updated checkout/setup-node to v5 and upload-artifact to v6 (Node 24). Legacy gitlink cleanup warning remains; preserve repository history and old sources. Separate phase14-15 workflow version changes require its own isolated validation.
- Remaining warnings include protected workspace/auth/staff/admin paths, retained legacy mobile code and screen lifecycle code. No rule disabling or exclusions added. Treat unresolved warnings and remaining E07/E09/E10 review as open; no award of 89/100 merely because tests pass.


## Continuation from 2730b5bc97de3edab2f55784661f13d316aa03fe

- [3414](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49117607090): all 3 jobs successful; 928 unit tests, 895 database assertions, 59 lint warnings and zero errors; benchmark 60/60, median 46.5 ms, p95 52 ms, maximum 60 ms.
- [3415](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49118251354): all 3 jobs successful; 931 unit tests and 55 lint warnings, zero errors.
- [3416](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49118447776): validation succeeded (933 unit tests, 52 lint warnings, zero errors); browser job succeeded. Restaurant restoration now initializes from the same validated original payload; no automatic send, price change, or change to settlement commands.
- E10: read-only loaders for purchases, returns, debts, catalog and inventory; shared latest-request lifecycle with scope and generation checks. The restricted debt transaction still reads only customer records, not supplier or cash data. Filter changes retain previous data only in the same store scope while write readiness is false. Actual IndexedDB fixture tests cover tenant boundaries and read-only results. The existing money calculations, mutations and SQL migrations are unchanged.
- E07/E09: consolidate adjacent identical report-animation, invalid-field border, mobile header height and four-column layout rules without changing their selector specificity or cascade position. Retain distinct dark palette, illustration, print and compatibility rules where equivalence is not proven. Full CSS review remains open.
- Git cleanup warning: the tree contains a mode-160000 gitlink `Daftar-Almahal-New` at `98d2582c47237956fbc3d752122e1f30b32da97a`, introduced in `6703dcd8278e47cdd790101efe24626325ca2625`. No .gitmodules mapping exists; checkout's post-job cleanup reports fatal "No url found for submodule path". Repository search did not establish the original remote. Preserve the link and history; no fabricated URL, removal, or suppression. This is a nonfatal cleanup warning, not a failed test.
- 3417 exposed three static assertions referring to superseded local loading setters. Update assertions to the actual shared read model while retaining their existing failure, stale-response and action-guard requirements. Do not treat 3417 as successful.
- Stage 4 remains open until the remaining Lint and engineering review are completed and the latest complete CI is confirmed. Stage 5 is not started.


## Continuation from 84b95a52b11e3127d47ef56865c6214c60d1d3f3

- [3419](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49119005868) passed all three jobs: 934 unit tests, 895 SQL assertions, 50 warnings/0 errors, 3042 visual contrast observations, 120 palettes, 60/60 local interactions within 200 ms (median 46.7 ms, p95 55.4 ms, max 59.4 ms). E13/E18 and signed offline PWA passed.
- [3420](https://github.com/kalmntsr43-dotcom/MY-app/actions/runs/49119886144) validation passed with 934 tests, 48 warnings/0 errors; cash and employee read snapshots retain original queries, domain services and write handlers. Employee details are published coherently rather than setting the selection before the details finish. Cash immediate confirmed closing receipt is preserved.
- Shared online read-only presentation for platform overview, store directory and membership audit: keep the verified server loaders, scope results by request identity and clear/invalidate on offline; no change to account access, membership write handlers, admin gate or permissions. Manual refresh remains necessary after disconnect. Added isolated tests for read-only cash/employee data, stale results and offline invalidation.
- E07/E09: merge adjacent identical dark heading/text and semantic secondary text declarations without changing selector specificity, relative cascade order or fixed print values. Other large CSS/legacy and privileged lifecycle paths remain open. Legacy gitlink remains unchanged pending verified source remote.
- No change to domain calculations, synchronization code, database migrations, production configuration, manual acceptance (0/10), or account state. Do not close Stage 4 until remaining criteria are evidenced.
