BEGIN;

SELECT plan(26);

INSERT INTO auth.users (
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) VALUES
(
  '00000000-0000-4000-8000-000000000221',
  'authenticated','authenticated','phase10-link-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000222',
  'authenticated','authenticated','phase10-link-existing@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000223',
  'authenticated','authenticated','phase10-legacy-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000224',
  'authenticated','authenticated','phase10-blocked-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000225',
  'authenticated','authenticated','phase10-inactive-owner@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
),
(
  '00000000-0000-4000-8000-000000000226',
  'authenticated','authenticated','phase10-store-id-collision@example.test','',
  now(),'{}'::jsonb,'{}'::jsonb,now(),now()
);

-- Seed prior associations as the migration/test owner, not as authenticated.
INSERT INTO public.stores(id,owner_user_id,name,activity)
VALUES
(
  '10000000-0000-4000-8000-000000000222',
  '00000000-0000-4000-8000-000000000222',
  'محل مرتبط سابقاً','mixed'
),
(
  '10000000-0000-4000-8000-000000000225',
  '00000000-0000-4000-8000-000000000225',
  'محل عضويته غير نشطة','mixed'
);

UPDATE public.store_memberships
SET status='suspended'
WHERE store_id='10000000-0000-4000-8000-000000000225'
  AND user_id='00000000-0000-4000-8000-000000000225';

UPDATE public.account_access
SET status='blocked'
WHERE user_id='00000000-0000-4000-8000-000000000224';

CREATE TEMP TABLE phase10_link_results (
  label text PRIMARY KEY,
  result jsonb NOT NULL
);
CREATE TEMP TABLE phase10_legacy_results (
  label text PRIMARY KEY,
  store_id uuid NOT NULL
);
GRANT SELECT,INSERT,UPDATE ON phase10_link_results TO authenticated;
GRANT SELECT,INSERT,UPDATE ON phase10_legacy_results TO authenticated;

SELECT ok(
  NOT has_function_privilege(
    'anon',
    'public.link_pending_store_for_current_user(uuid,uuid,text,text,boolean,integer)',
    'EXECUTE'
  ),
  'anonymous users cannot execute the public cloud-link RPC'
);

SELECT ok(
  has_function_privilege(
    'authenticated',
    'public.link_pending_store_for_current_user(uuid,uuid,text,text,boolean,integer)',
    'EXECUTE'
  ),
  'authenticated users can execute the public cloud-link RPC'
);

SELECT ok(
  has_function_privilege(
    'authenticated',
    'private.link_pending_store_for_current_user_impl(uuid,uuid,text,text,boolean,integer)',
    'EXECUTE'
  ),
  'the invoker wrapper can call the private SECURITY DEFINER implementation'
);

SELECT ok(
  NOT has_table_privilege(
    'authenticated','private.store_link_requests','SELECT'
  ),
  'authenticated users cannot read the private idempotency table directly'
);

SELECT ok(
  NOT has_function_privilege(
    'anon',
    'private.link_pending_store_for_current_user_impl(uuid,uuid,text,text,boolean,integer)',
    'EXECUTE'
  ),
  'anonymous users cannot execute the private implementation'
);

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000000221',
  true
);
SELECT set_config('request.jwt.claim.role','authenticated',true);

INSERT INTO phase10_link_results(label,result)
SELECT 'created', public.link_pending_store_for_current_user(
  '10000000-0000-4000-8000-000000000221',
  '20000000-0000-4000-8000-000000000221',
  'محل الربط الأول','mixed',true,1
);

SELECT is(
  (SELECT result->>'request_outcome' FROM phase10_link_results WHERE label='created'),
  'created',
  'first link creates a new cloud store'
);

SELECT is(
  (SELECT result->>'store_id' FROM phase10_link_results WHERE label='created'),
  '10000000-0000-4000-8000-000000000221',
  'first link preserves the exact local store UUID'
);

SELECT is(
  (SELECT count(*)::integer FROM public.store_memberships
   WHERE store_id='10000000-0000-4000-8000-000000000221'
     AND user_id='00000000-0000-4000-8000-000000000221'
     AND role='owner' AND status='active'),
  1,
  'the existing store trigger creates exactly one active owner membership'
);

SELECT is(
  (SELECT currency_code FROM public.stores
   WHERE id='10000000-0000-4000-8000-000000000221'),
  'YER',
  'the server fixes the linked store currency to YER'
);

INSERT INTO phase10_link_results(label,result)
SELECT 'replayed', public.link_pending_store_for_current_user(
  '10000000-0000-4000-8000-000000000221',
  '20000000-0000-4000-8000-000000000221',
  'محل الربط الأول','mixed',true,1
);

SELECT is(
  (SELECT result->>'request_outcome' FROM phase10_link_results WHERE label='replayed'),
  'replayed',
  'an identical retry returns a replay outcome'
);

SELECT is(
  (SELECT result->>'store_id' FROM phase10_link_results WHERE label='replayed'),
  '10000000-0000-4000-8000-000000000221',
  'an identical retry returns the same store UUID'
);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000221',
       '20000000-0000-4000-8000-000000000221',
       'اسم مختلف','mixed',true,1
     ) $$,
  '22023',
  'store_link_idempotency_key_payload_conflict',
  'the same key with changed settings is rejected'
);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000229',
       '20000000-0000-4000-8000-000000000221',
       'محل الربط الأول','mixed',true,1
     ) $$,
  '22023',
  'store_link_idempotency_key_payload_conflict',
  'the same key with a changed store UUID is rejected'
);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000229',
       '20000000-0000-4000-8000-000000000229',
       'محل جديد','mixed',true,2
     ) $$,
  '22023',
  'store_link_protocol_version_unsupported',
  'unsupported protocol versions are rejected'
);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000229',
       '20000000-0000-4000-8000-000000000228',
       'محل آخر','mixed',true,1
     ) $$,
  '55000',
  'store_link_existing_account_association_requires_review',
  'a new key cannot create a second store for an already linked account'
);

SELECT set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000000226',
  true
);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000221',
       '20000000-0000-4000-8000-000000000226',
       'محل متعارض','mixed',true,1
     ) $$,
  '23505',
  'store_link_request_or_store_id_conflict',
  'a different account cannot reserve a store UUID already linked to another user'
);

SELECT set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000000222',
  true
);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000227',
       '20000000-0000-4000-8000-000000000227',
       'محل جديد','mixed',true,1
     ) $$,
  '55000',
  'store_link_existing_account_association_requires_review',
  'an account with an existing owner association requires manual review'
);

SELECT set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000000225',
  true
);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000228',
       '20000000-0000-4000-8000-000000000228',
       'محل جديد','mixed',true,1
     ) $$,
  '55000',
  'store_link_existing_account_association_requires_review',
  'an inactive membership also blocks automatic relinking'
);

SELECT set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000000223',
  true
);

INSERT INTO phase10_legacy_results(label,store_id)
SELECT 'created', public.create_store_for_current_user(
  'محل العميل القديم','mixed',true
);

SELECT ok(
  (SELECT store_id IS NOT NULL FROM phase10_legacy_results WHERE label='created'),
  'the legacy RPC preserves its UUID-returning creation contract'
);

INSERT INTO phase10_legacy_results(label,store_id)
SELECT 'replayed', public.create_store_for_current_user(
  'محل العميل القديم','mixed',true
);

SELECT is(
  (SELECT store_id FROM phase10_legacy_results WHERE label='replayed'),
  (SELECT store_id FROM phase10_legacy_results WHERE label='created'),
  'the legacy RPC retry returns the same existing store UUID'
);

SELECT throws_ok(
  $$ SELECT public.create_store_for_current_user('اسم مختلف','mixed',true) $$,
  '55000',
  'legacy_store_creation_requires_review',
  'the legacy RPC does not create a second store for changed settings'
);

SELECT set_config(
  'request.jwt.claim.sub',
  '00000000-0000-4000-8000-000000000224',
  true
);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000224',
       '20000000-0000-4000-8000-000000000224',
       'محل حساب موقوف','mixed',true,1
     ) $$,
  '42501',
  'account_access_denied',
  'a blocked account cannot link a store'
);

SELECT throws_ok(
  $$ SELECT public.create_store_for_current_user('محل حساب موقوف','mixed',true) $$,
  '42501',
  'account_access_denied',
  'a blocked account cannot use the legacy creation RPC'
);

SELECT set_config('request.jwt.claim.sub','',true);

SELECT throws_ok(
  $$ SELECT public.link_pending_store_for_current_user(
       '10000000-0000-4000-8000-000000000229',
       '20000000-0000-4000-8000-000000000229',
       'محل بلا جلسة','mixed',true,1
     ) $$,
  '42501',
  'authentication_required',
  'the link RPC rejects a missing authenticated identity'
);

RESET ROLE;

SELECT ok(
  NOT has_table_privilege('authenticated','public.stores','INSERT'),
  'the official cloud-link migration preserves the earlier direct INSERT privilege closure'
);

SELECT ok(
  NOT has_column_privilege('authenticated','public.stores','id','INSERT'),
  'the cloud-link draft leaves no effective column INSERT privilege'
);

SELECT * FROM finish();
ROLLBACK;
