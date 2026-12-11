# Google sign-in — Stage 7 release setup

The browser uses Supabase Auth's Google OAuth provider, not a custom password form. Existing account access, 30-day trial initialization, membership scope and subscription checks still apply. No separate account or entitlement table.

## Hosted setup (project owner, before release)

1. In Google Auth Platform create a Web application OAuth client. Configure consent branding and the actual production origin; use the precise redirect URI shown by the project's Google provider settings: `https://yazhaltlreodwbyeclus.supabase.co/auth/v1/callback`.
2. In [Supabase Authentication providers](https://supabase.com/dashboard/project/yazhaltlreodwbyeclus/auth/providers), enable Google and enter the Google client ID and secret directly in the dashboard. Do not commit, paste into chat, or put the secret in VITE variables.
3. In Authentication URL configuration, set the final app origin and allow the exact origin used as redirectTo. Do not allow arbitrary wildcard hosts.
4. Test a real Google account: signup produces one Auth UUID and one 30-day entitlement; returning login preserves UUID, trial start, paid expiry and store; blocked accounts remain blocked. A separate guest should first convert its current identity by email; do not sign out or merge shops automatically.
5. Configure verified SMTP for public email linking and password recovery and test delivery before release.

Current hosted provider settings cannot be changed using available database tools; no real OAuth credentials provided. Google button checks public provider status and shows a clear fallback if disabled. Local automated tests deliberately do not impersonate Google or claim an external sign-in succeeded.

Official reference: https://supabase.com/docs/guides/auth/social-sign-in/auth-google
