#!/usr/bin/env bash
set -euo pipefail
# Isolated local Supabase only. No hosted credentials or remote override.
DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
owner="$(cat /proc/sys/kernel/random/uuid)"
staff="$(cat /proc/sys/kernel/random/uuid)"
store="$(cat /proc/sys/kernel/random/uuid)"
a="$(mktemp)"; b="$(mktemp)"; ea="$(mktemp)"; eb="$(mktemp)"
trap 'rm -f "$a" "$b" "$ea" "$eb"' EXIT
psql -X "$DB_URL" -v ON_ERROR_STOP=1 -q <<SQL
INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES ('$owner','authenticated','authenticated','$owner@example.test','',now(),'{}','{}',now(),now()),
('$staff','authenticated','authenticated','$staff@example.test','',now(),'{}','{}',now(),now());
INSERT INTO public.stores(id,owner_user_id,name,activity) VALUES('$store','$owner','isolated staff race','mixed');
SQL
rpc(){
  local actor="$1" query="$2"
  psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "
  BEGIN;
  SET LOCAL ROLE authenticated;
  SET LOCAL request.jwt.claim.sub = '$actor';
  SET LOCAL request.jwt.claim.role = 'authenticated';
  SELECT pg_sleep(0.15);
  $query
  COMMIT;"
}
rpc "$owner" "SELECT public.create_staff_invitation('$store','$staff','cashier');" >"$a" 2>"$ea" & pa=$!
rpc "$owner" "SELECT public.create_staff_invitation('$store','$staff','cashier');" >"$b" 2>"$eb" & pb=$!
wait "$pa"; wait "$pb"
id_a="$(tail -n 1 "$a" | jq -er 'select(.status=="invited")|.id')"
id_b="$(tail -n 1 "$b" | jq -er 'select(.status=="invited")|.id')"
test "$id_a" = "$id_b"
invite_at="$(tail -n 1 "$a" | jq -er .updated_at)"
rpc "$staff" "SELECT public.respond_staff_invitation('$store','$id_a','$invite_at','accept');" | tail -n 1 | jq -e '.outcome=="accept"' >/dev/null
updated="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "SELECT updated_at FROM public.store_memberships WHERE id='$id_a'")"
# Both writers use the same optimistic version. Exactly one change may commit.
rpc "$owner" "SELECT public.update_staff_membership('$store','$id_a','$updated','manager','active');" >"$a" 2>"$ea" & pa=$!
rpc "$owner" "SELECT public.update_staff_membership('$store','$id_a','$updated','cashier','suspended');" >"$b" 2>"$eb" & pb=$!
set +e
wait "$pa"; sa=$?
wait "$pb"; sb=$?
set -e
if [ "$sa" -eq 0 ] && [ "$sb" -ne 0 ]; then grep -q staff_membership_stale "$eb"
elif [ "$sb" -eq 0 ] && [ "$sa" -ne 0 ]; then grep -q staff_membership_stale "$ea"
else echo "Expected exactly one optimistic update to win"; cat "$ea" "$eb"; exit 1; fi
counts="$(psql -X "$DB_URL" -v ON_ERROR_STOP=1 -qAt -c "SELECT
 (SELECT count(*) FROM public.store_memberships WHERE store_id='$store' AND user_id='$staff') || ':' ||
 (SELECT count(*) FROM public.store_memberships WHERE store_id='$store' AND role='owner' AND status='active') || ':' ||
 (SELECT count(*) FROM public.audit_logs WHERE store_id='$store' AND action='staff_invitation_created') || ':' ||
 (SELECT count(*) FROM public.audit_logs WHERE store_id='$store' AND action='staff_invitation_accept') || ':' ||
 (SELECT count(*) FROM public.audit_logs WHERE store_id='$store' AND action='staff_membership_updated')")"
test "$counts" = "1:1:1:1:1"
echo "PASS Stage 6: concurrent identical invitations yield one invite; optimistic role/status race has one winner, one audit event and unchanged active owner"
