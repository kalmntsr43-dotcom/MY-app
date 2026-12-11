# Stage 5 offline owner permission — release gate

The configured browser feature passed isolated production-bundle acceptance in run 48844018245. The hosted Edge wrapper and live key configuration remain a separate release gate. The connected Supabase actions expose no secret-write API; do not put a private key in source, migrations, GitHub logs, chat, or VITE variables.

## Operator-only preparation

Use a trusted operator machine with Node and an authenticated Supabase CLI. Run `node scripts/prepare-offline-owner-lease.mjs --self-test` (no file/external writes), then invoke it with a new private absolute directory outside the repository. It generates a matching P-256 JWK pair, checks sign/verify and writes separate files. Keep the private file under restricted filesystem permissions; on Windows explicitly restrict its ACL. Do not upload it to GitHub or the app host. Existing files/directories are refused to prevent accidental rotation.

Check `supabase secrets set --help` and `supabase functions deploy --help` on the installed CLI. On explicit release authorization only, provision the private env file into the approved Supabase project `yazhaltlreodwbyeclus` using the CLI's env-file option and deploy only the tested offline-owner-lease function. Configure the frontend build with the public JWK from the separate public file, never the private file. Frontend deployment remains deferred to Stage 10. Do not change Auth JWT signing keys.

Before enabling, validate hosted issuer returns 401 without auth, 403 for blocked/non-owner, and a matching signed lease for an authorized owner with bounded expiry. Use an isolated test project for synthetic user creation; use approved real owner only for non-mutating live verification. Confirm no private key in bundle/logs, correct audience, expiry, device binding and reconnect behavior. Revocation can take up to the offline lease duration while disconnected; local browser clock checks are best effort. Rotation invalidates prior leases; coordinate both issuer and public frontend configuration.

No production key or deployment was performed by adding this runbook.

## Stage 5 engineering handoff
Final scoped engineering run 48849999601 passed all three jobs on a23424637adb97f5d747ca3c00e692fab8f39d88. The offline owner feature remains disabled in the actual production environment until the private issuer configuration, hosted function, matching public frontend JWK and live non-mutating verification are complete. The Stage 10 release checklist must retain these requirements; no signing key has been generated or stored for production by this work. Do not treat engineering closure as authorization to publish or as proof of hosted functionality.
