-- Read-only hosted operational readiness check. Aggregate counts only, no user identifiers.
-- A zero ready count blocks admin usage/release; never auto-unblock or confirm a user.
-- Schema promotion on 2026-12-11 was explicitly authorized with zero active sessions and a verified privileged operator recovery path.
select count(*) as admin_count,
 count(*) filter(where aa.status='blocked') as blocked_admin_count,
 count(*) filter(where u.id is null or aa.user_id is null) as missing_identity_or_access_count,
 count(*) filter(where u.is_anonymous) as anonymous_admin_count,
 count(*) filter(where not u.is_anonymous and u.email_confirmed_at is null) as unconfirmed_admin_count,
 count(*) filter(where aa.status='active' and not u.is_anonymous
   and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
   and (aa.subscription_until>now() or aa.trial_started_at+make_interval(days=>aa.trial_days)>now())) as ready_admin_count
from public.app_admins a
left join auth.users u on u.id=a.user_id
left join public.account_access aa on aa.user_id=a.user_id;
