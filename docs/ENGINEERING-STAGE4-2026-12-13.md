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
