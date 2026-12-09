-- =============================================================================
-- PHASE 10 / PART 2 — CLOUD STORE LINK RPC
-- REVIEW DRAFT ONLY — NOT A DEPLOYABLE / APPLIED MIGRATION
-- Branch: feature/phase-10-store-onboarding-2026-12-09
-- Design base: cfa0e7d61e9bab2b5a9ec747b4aae5083004fc3a
--
-- DO NOT RUN THIS FILE AGAINST ANY DATABASE.
-- This file is intentionally stored under docs/drafts, not supabase/migrations.
-- A real migration filename must be generated later with "supabase migration new"
-- after the local Supabase CLI and migration history are reconciled.
--
-- READ-ONLY PREFLIGHT FINDINGS (2026-12-09):
-- 1) public.stores: id UUID PK; name CHECK is 1..160 chars after trim;
--    activity allowlist matches the design; currency_code is fixed to YER;
--    prevent_negative_stock is NOT NULL DEFAULT true;
--    onboarding_completed is NOT NULL DEFAULT false.
-- 2) public.store_memberships: UNIQUE(store_id,user_id), role/status checks;
--    active owner membership is created by AFTER INSERT trigger
--    public.trg_add_store_owner_membership -> public.add_store_owner_membership().
--    That trigger is the ONLY owner-membership creation path in this draft.
-- 3) public.operation_requests is NOT suitable for this flow:
--    UNIQUE(store_id,idempotency_key), store_id FK to an already-existing store,
--    no user-scoped unique key. It cannot safely reserve a request before
--    inserting the local store ID.
-- 4) Existing public.create_store_for_current_user(text,text,boolean) remains
--    SECURITY DEFINER and EXECUTE is granted to authenticated. This draft now
--    includes a proposed CREATE OR REPLACE compatibility body preserving its
--    exact signature and UUID return type. It serializes by locking auth.users,
--    returns the existing store UUID only for one exact active-owner match,
--    and rejects mismatches/inactive memberships for manual review. It does
--    not revoke EXECUTE or retire the legacy route. Direct UPDATE callers must
--    still be inventoried; this function cannot protect paths that bypass it.
-- 5) Current live stores.name constraint caps the value at 160 characters.
--    The design contract explicitly requires 2..160 after btrim, preserving
--    case and internal spaces; FirstRunWizard.tsx currently has maxLength=160.
-- 6) The live migration ledger and committed branch migration directory must
--    be reconciled before assigning a real migration timestamp. Do not infer a
--    timestamp from the branch's last committed filename.
-- 7) Verify in Supabase Dashboard -> Settings -> API -> Data API that schema
--    "private" is absent from Exposed schemas. PostgreSQL queries alone do not
--    prove the PostgREST exposed-schema setting.
-- 8) The official migration filename is intentionally not guessed. Reconcile
--    `supabase migration list --linked` with the live ledger and local files,
--    then generate it with `supabase migration new phase10_cloud_link_rpc`.
-- 9) Read-only privilege inspection confirmed authenticated currently has
--    INSERT, SELECT, and UPDATE on public.stores; stores_owner_insert is an
--    INSERT RLS policy. The inspected app creation path in src/data/cloudStore.ts
--    calls create_store_for_current_user; its existing-store path uses UPDATE.
--    No direct INSERT/upsert of public.stores was found in the inspected
--    onboarding/data call sites. This is a bounded source review, NOT proof
--    that no other branch, generated client, deployed older client, or external
--    integration inserts directly. Complete a repository-wide and deployed-
--    client consumer inventory before applying the privilege change.
-- 10) Selected mitigation: revoke direct table INSERT from authenticated,
--     but ONLY after proving no INSERT grant is inherited through PUBLIC or
--     another role, and no column-level INSERT grants remain. The SQL preflight
--     below fails closed if any such alternate grant exists. Keep the RLS
--     stores_owner_insert policy: it is a row policy, not a SQL privilege.
-- 11) Branch-source inventory performed for this draft (not a claim about
--     deployed/old clients): inspected cloudStore.ts, workspaceStores.ts,
--     syncWorker.ts, App.tsx, ShopWorkspace.tsx, FirstRunWizard.tsx,
--     supabaseClient.ts, db.ts, repositories.ts, main.tsx, package.json and
--     supabase/config.toml. In cloudStore.ts, stores access is SELECT at the
--     membership/verification lookups, UPDATE for an existing owner store,
--     and create_store_for_current_user RPC for first creation. No direct
--     .from('stores').insert()/upsert() was found in those inspected files.
--     A complete branch-wide scan of every source/test/script/SQL/edge-function
--     file, generated client, external integration, and every deployed older
--     client has NOT been proven by this bounded inspection. Before applying,
--     run and archive a full git grep/code-search inventory on this exact
--     commit, inspect every hit and deployed release/client version, and
--     explicitly classify direct INSERT, upsert, RPC and UPDATE consumers.
--     Do not treat "no hit in selected files" as proof of no consumer.
-- 12) Migration history is currently NOT reconciled: the branch tree contains
--     51 committed SQL migration files; the latest committed local
--     migration is supabase/migrations/202612090014_phase6_employee_payroll_ledger.sql. Prior read-only live audit recorded
--     59 applied migrations with latest version 20261209123050. These counts/
--     versions differ and must be reconciled against the exact current linked
--     ledger before any official migration file is generated. Do not change
--     or repair the live ledger as part of this draft task.
-- 13) supabase CLI is not a package.json dependency; a prior local environment
--     check reported supabase: command not found. Before creating an official
--     file, verify supabase --version and supabase migration new --help in
--     the actual project workspace. If unavailable, stop and arrange CLI setup.
--     Then reconcile supabase migration list --linked with committed local
--     files and the recorded live ledger, resolve missing/divergent migrations
--     without guessing, and only then run supabase migration new
--     phase10_cloud_link_rpc. Do not apply, push, link, repair, or otherwise
--     mutate the live Supabase database during this workflow.
--
-- This draft proposes replacing the legacy RPC body in-place while preserving
-- its signature/return type; it does not change the owner trigger, RLS policies,
-- onboarding_completed semantics, or any Phase 9 objects.
-- onboarding_completed=true below preserves the current first-run meaning:
-- local onboarding inputs were completed. It is NOT a signal that Outbox sync
-- has completed.
-- =============================================================================

BEGIN;

-- Fail closed if another component has created this schema since the audit.
DO $preflight$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace
    WHERE nspname = 'private'
  ) THEN
    RAISE EXCEPTION
      'private schema already exists; inspect ownership, exposure, and objects before continuing';
  END IF;
END;
$preflight$;

CREATE SCHEMA private AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated;

-- -----------------------------------------------------------------------------
-- LEGACY CLIENT COMPATIBILITY
-- Preserve the old PostgREST signature and UUID result while preventing this
-- entry point from bypassing the new account/store association policy.
-- This function shares the auth.users row lock with the new RPC below.
-- Existing owner membership is returned only for an exact settings match.
-- Any inactive membership, extra membership, mismatch, or ambiguous history
-- stops for manual review; no role promotion or membership reactivation occurs.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_store_for_current_user(
  p_name text,
  p_activity text,
  p_prevent_negative_stock boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $legacy$
DECLARE
  v_user_id uuid;
  v_name text;
  v_prevent_negative_stock boolean;
  v_owned_store_count integer;
  v_membership_count integer;
  v_store_id uuid;
  v_existing_name text;
  v_existing_activity text;
  v_existing_prevent_negative_stock boolean;
  v_existing_currency_code text;
  v_membership_status text;
  v_membership_role text;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required'
      USING ERRCODE = '42501';
  END IF;

  IF NOT COALESCE(public.is_current_user_account_allowed(), false) THEN
    RAISE EXCEPTION 'account_access_denied'
      USING ERRCODE = '42501';
  END IF;

  v_name := pg_catalog.btrim(p_name);
  v_prevent_negative_stock := COALESCE(p_prevent_negative_stock, true);

  IF p_name IS NULL
     OR pg_catalog.char_length(v_name) < 2
     OR pg_catalog.char_length(v_name) > 160 THEN
    RAISE EXCEPTION 'store_name_must_be_2_to_160_characters'
      USING ERRCODE = '22023';
  END IF;

  IF p_activity IS NULL OR p_activity NOT IN (
    'grocery', 'electronics', 'clothing', 'perfume',
    'household', 'wholesale', 'mixed'
  ) THEN
    RAISE EXCEPTION 'store_activity_invalid'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize the legacy and new RPC paths for this authenticated user.
  PERFORM 1
  FROM auth.users AS u
  WHERE u.id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authenticated_user_not_found'
      USING ERRCODE = '42501';
  END IF;

  SELECT pg_catalog.count(*)
  INTO v_owned_store_count
  FROM public.stores AS s
  WHERE s.owner_user_id = v_user_id;

  SELECT pg_catalog.count(*)
  INTO v_membership_count
  FROM public.store_memberships AS m
  WHERE m.user_id = v_user_id;

  IF v_owned_store_count = 1 AND v_membership_count = 1 THEN
    SELECT
      s.id,
      s.name,
      s.activity,
      s.prevent_negative_stock,
      s.currency_code,
      m.status,
      m.role
    INTO
      v_store_id,
      v_existing_name,
      v_existing_activity,
      v_existing_prevent_negative_stock,
      v_existing_currency_code,
      v_membership_status,
      v_membership_role
    FROM public.stores AS s
    JOIN public.store_memberships AS m
      ON m.store_id = s.id
     AND m.user_id = v_user_id
    WHERE s.owner_user_id = v_user_id;

    IF FOUND
       AND v_membership_status = 'active'
       AND v_membership_role = 'owner'
       AND v_existing_name IS NOT DISTINCT FROM v_name
       AND v_existing_activity IS NOT DISTINCT FROM p_activity
       AND v_existing_prevent_negative_stock IS NOT DISTINCT FROM v_prevent_negative_stock
       AND v_existing_currency_code IS NOT DISTINCT FROM 'YER' THEN
      RETURN v_store_id;
    END IF;
  END IF;

  -- Any existing membership row, including inactive/suspended/cancelled, or
  -- any owned store without the exact single-owner replay above, requires
  -- review. Never auto-create a second store or reactivate an old membership.
  IF v_owned_store_count > 0 OR v_membership_count > 0 THEN
    RAISE EXCEPTION 'legacy_store_creation_requires_review'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.stores (
    owner_user_id,
    name,
    activity,
    prevent_negative_stock,
    onboarding_completed,
    currency_code
  )
  VALUES (
    v_user_id,
    v_name,
    p_activity,
    v_prevent_negative_stock,
    true,
    'YER'
  )
  RETURNING id INTO v_store_id;

  -- The existing AFTER INSERT trigger is the sole owner-membership creator.
  SELECT m.status, m.role
  INTO v_membership_status, v_membership_role
  FROM public.store_memberships AS m
  WHERE m.store_id = v_store_id
    AND m.user_id = v_user_id;

  IF NOT FOUND
     OR v_membership_status IS DISTINCT FROM 'active'
     OR v_membership_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'store_owner_membership_trigger_verification_failed'
      USING ERRCODE = '55000';
  END IF;

  RETURN v_store_id;
END;
$legacy$;

ALTER FUNCTION public.create_store_for_current_user(text, text, boolean)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.create_store_for_current_user(text, text, boolean)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_store_for_current_user(text, text, boolean)
  TO authenticated;


CREATE TABLE private.store_link_requests (
  request_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  user_id uuid NOT NULL
    REFERENCES auth.users(id) ON DELETE CASCADE,
  idempotency_key uuid NOT NULL,
  store_id uuid NOT NULL,
  canonical_payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'processing',
  result_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  completed_at timestamptz,

  CONSTRAINT store_link_requests_payload_object_check
    CHECK (pg_catalog.jsonb_typeof(canonical_payload) = 'object'),

  CONSTRAINT store_link_requests_status_check
    CHECK (status IN ('processing', 'completed')),

  CONSTRAINT store_link_requests_completion_check
    CHECK (
      (status = 'processing' AND result_payload IS NULL AND completed_at IS NULL)
      OR
      (status = 'completed'
        AND pg_catalog.jsonb_typeof(result_payload) = 'object'
        AND completed_at IS NOT NULL)
    ),

  CONSTRAINT store_link_requests_user_key_unique
    UNIQUE (user_id, idempotency_key),

  CONSTRAINT store_link_requests_store_unique
    UNIQUE (store_id),

  -- Deferred because the request key is reserved before the store row is
  -- inserted, but both writes commit or roll back in the same transaction.
  CONSTRAINT store_link_requests_store_fk
    FOREIGN KEY (store_id)
    REFERENCES public.stores(id)
    ON DELETE RESTRICT
    DEFERRABLE INITIALLY DEFERRED
);

ALTER TABLE private.store_link_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.store_link_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.store_link_requests FROM PUBLIC, anon, authenticated;

-- Privileged implementation stays in a non-exposed schema.
CREATE FUNCTION private.link_pending_store_for_current_user_impl(
  p_store_id uuid,
  p_idempotency_key uuid,
  p_name text,
  p_activity text,
  p_prevent_negative_stock boolean,
  p_protocol_version integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid;
  v_name text;
  v_activity text;
  v_payload jsonb;
  v_request private.store_link_requests%ROWTYPE;
  v_request_id uuid;
  v_owner_user_id uuid;
  v_currency_code text;
  v_membership_status text;
  v_membership_role text;
  v_result jsonb;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required'
      USING ERRCODE = '42501';
  END IF;

  IF NOT COALESCE(public.is_current_user_account_allowed(), false) THEN
    RAISE EXCEPTION 'account_access_denied'
      USING ERRCODE = '42501';
  END IF;

  IF p_store_id IS NULL
     OR p_idempotency_key IS NULL
     OR p_name IS NULL
     OR p_activity IS NULL
     OR p_prevent_negative_stock IS NULL
     OR p_protocol_version IS NULL THEN
    RAISE EXCEPTION 'store_link_required_input_missing'
      USING ERRCODE = '22023';
  END IF;

  v_name := pg_catalog.btrim(p_name);
  v_activity := pg_catalog.btrim(p_activity);

  IF pg_catalog.char_length(v_name) < 2
     OR pg_catalog.char_length(v_name) > 160 THEN
    RAISE EXCEPTION 'store_name_must_be_2_to_160_characters'
      USING ERRCODE = '22023';
  END IF;

  IF v_activity NOT IN (
    'grocery', 'electronics', 'clothing', 'perfume',
    'household', 'wholesale', 'mixed'
  ) THEN
    RAISE EXCEPTION 'store_activity_invalid'
      USING ERRCODE = '22023';
  END IF;

  IF p_protocol_version <> 1 THEN
    RAISE EXCEPTION 'store_link_protocol_version_unsupported'
      USING ERRCODE = '22023';
  END IF;

  v_payload := pg_catalog.jsonb_build_object(
    'store_id', p_store_id,
    'name', v_name,
    'activity', v_activity,
    'prevent_negative_stock', p_prevent_negative_stock,
    'protocol_version', p_protocol_version,
    'currency_code', 'YER'
  );

  -- REQUIRED PRECEDENCE — first lookup immediately after auth and canonical
  -- payload construction. Search by auth.uid() + idempotency key ONLY; do not
  -- add store_id or canonical_payload to this WHERE clause.
  SELECT r.*
  INTO v_request
  FROM private.store_link_requests AS r
  WHERE r.user_id = v_user_id
    AND r.idempotency_key = p_idempotency_key;

  -- Serialize all link attempts for this auth user, then repeat the
  -- authoritative key-only lookup under the lock. The second read closes the
  -- race where a concurrent request committed after the first read.
  PERFORM 1
  FROM auth.users AS u
  WHERE u.id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authenticated_user_not_found'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.*
  INTO v_request
  FROM private.store_link_requests AS r
  WHERE r.user_id = v_user_id
    AND r.idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF v_request.store_id IS DISTINCT FROM p_store_id
       OR v_request.canonical_payload IS DISTINCT FROM v_payload THEN
      RAISE EXCEPTION 'store_link_idempotency_key_payload_conflict'
        USING ERRCODE = '22023';
    END IF;

    IF v_request.status <> 'completed' OR v_request.result_payload IS NULL THEN
      RAISE EXCEPTION 'store_link_request_requires_recovery'
        USING ERRCODE = '55000';
    END IF;

    -- A replay is valid only while the same user still owns the same store
    -- and has the active owner membership created by the existing trigger.
    SELECT
      s.owner_user_id,
      s.currency_code,
      m.status,
      m.role
    INTO
      v_owner_user_id,
      v_currency_code,
      v_membership_status,
      v_membership_role
    FROM public.stores AS s
    LEFT JOIN public.store_memberships AS m
      ON m.store_id = s.id
     AND m.user_id = v_user_id
    WHERE s.id = v_request.store_id;

    IF NOT FOUND
       OR v_owner_user_id IS DISTINCT FROM v_user_id
       OR v_currency_code IS DISTINCT FROM 'YER'
       OR v_membership_status IS DISTINCT FROM 'active'
       OR v_membership_role IS DISTINCT FROM 'owner' THEN
      RAISE EXCEPTION 'store_link_replay_requires_owner_recovery'
        USING ERRCODE = '55000';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'store_id', v_request.store_id,
      'owner_user_id', v_owner_user_id,
      'owner_membership_status', v_membership_status,
      'owner_membership_role', v_membership_role,
      'currency_code', v_currency_code,
      'request_outcome', 'replayed',
      'protocol_version', p_protocol_version
    );
  END IF;

  -- Only a genuinely new key reaches the account/store conflict checks.
  -- Any membership row (active OR inactive/suspended/cancelled) is a stop
  -- condition. Existing owned stores also require review even if their
  -- membership row was removed. No role is promoted and no membership revived.
  IF EXISTS (
       SELECT 1
       FROM public.store_memberships AS m
       WHERE m.user_id = v_user_id
     )
     OR EXISTS (
       SELECT 1
       FROM public.stores AS s
       WHERE s.owner_user_id = v_user_id
     ) THEN
    RAISE EXCEPTION 'store_link_existing_account_association_requires_review'
      USING ERRCODE = '55000';
  END IF;

  -- Reserve the user-scoped key and store ID before inserting the store.
  -- The deferred FK is checked at transaction commit. Any later failure
  -- rolls back this reservation and the trigger-created membership together.
  BEGIN
    INSERT INTO private.store_link_requests (
      user_id,
      idempotency_key,
      store_id,
      canonical_payload,
      status
    )
    VALUES (
      v_user_id,
      p_idempotency_key,
      p_store_id,
      v_payload,
      'processing'
    )
    RETURNING request_id INTO v_request_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'store_link_request_or_store_id_conflict'
        USING ERRCODE = '23505';
  END;

  BEGIN
    INSERT INTO public.stores (
      id,
      owner_user_id,
      name,
      activity,
      currency_code,
      prevent_negative_stock,
      onboarding_completed
    )
    VALUES (
      p_store_id,
      v_user_id,
      v_name,
      v_activity,
      'YER',
      p_prevent_negative_stock,
      true
    );
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'store_link_store_id_unavailable'
        USING ERRCODE = '23505';
  END;

  -- The existing AFTER INSERT trigger is the only owner-membership creator.
  SELECT m.status, m.role
  INTO v_membership_status, v_membership_role
  FROM public.store_memberships AS m
  WHERE m.store_id = p_store_id
    AND m.user_id = v_user_id;

  IF NOT FOUND
     OR v_membership_status IS DISTINCT FROM 'active'
     OR v_membership_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'store_owner_membership_trigger_verification_failed'
      USING ERRCODE = '55000';
  END IF;

  v_result := pg_catalog.jsonb_build_object(
    'store_id', p_store_id,
    'owner_user_id', v_user_id,
    'owner_membership_status', v_membership_status,
    'owner_membership_role', v_membership_role,
    'currency_code', 'YER',
    'protocol_version', p_protocol_version
  );

  UPDATE private.store_link_requests
  SET status = 'completed',
      result_payload = v_result,
      completed_at = pg_catalog.now()
  WHERE request_id = v_request_id;

  RETURN v_result || pg_catalog.jsonb_build_object(
    'request_outcome', 'created'
  );
END;
$function$;

ALTER FUNCTION private.link_pending_store_for_current_user_impl(
  uuid, uuid, text, text, boolean, integer
) OWNER TO postgres;

REVOKE ALL ON FUNCTION private.link_pending_store_for_current_user_impl(
  uuid, uuid, text, text, boolean, integer
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.link_pending_store_for_current_user_impl(
  uuid, uuid, text, text, boolean, integer
) TO authenticated;

-- Public PostgREST entry point is SECURITY INVOKER. The privileged body is
-- isolated in the non-exposed private schema above.
CREATE FUNCTION public.link_pending_store_for_current_user(
  p_store_id uuid,
  p_idempotency_key uuid,
  p_name text,
  p_activity text,
  p_prevent_negative_stock boolean,
  p_protocol_version integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT private.link_pending_store_for_current_user_impl(
    p_store_id,
    p_idempotency_key,
    p_name,
    p_activity,
    p_prevent_negative_stock,
    p_protocol_version
  );
$function$;

ALTER FUNCTION public.link_pending_store_for_current_user(
  uuid, uuid, text, text, boolean, integer
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.link_pending_store_for_current_user(
  uuid, uuid, text, text, boolean, integer
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.link_pending_store_for_current_user(
  uuid, uuid, text, text, boolean, integer
) TO authenticated;

-- Close the alternate store-creation path through direct Data API INSERT.
-- The existing stores_owner_insert RLS policy is intentionally retained:
-- a policy filters rows but does not itself grant table privileges.
--
-- Fail closed if INSERT is also granted to PUBLIC or to any role whose
-- privileges authenticated can currently inherit (including transitive
-- memberships). Do not revoke a shared role's grant implicitly: resolve any
-- such grant as a separately reviewed privilege change first.
DO $stores_insert_preflight$
DECLARE
  v_alternate_table_grant boolean;
  v_alternate_column_grant boolean;
  v_direct_authenticated_grant boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
    ) AS acl
    WHERE c.oid = 'public.stores'::regclass
      AND acl.privilege_type = 'INSERT'
      AND acl.grantee <> 'authenticated'::regrole
      AND (
        CASE
          WHEN acl.grantee = 0 THEN true
          ELSE pg_catalog.pg_has_role('authenticated', acl.grantee, 'USAGE')
        END
      )
  ) INTO v_alternate_table_grant;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_attribute AS a
      ON a.attrelid = c.oid
     AND a.attnum > 0
     AND NOT a.attisdropped
    CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS acl
    WHERE c.oid = 'public.stores'::regclass
      AND acl.privilege_type = 'INSERT'
      AND (
        CASE
          WHEN acl.grantee = 0 THEN true
          WHEN acl.grantee = 'authenticated'::regrole THEN true
          ELSE pg_catalog.pg_has_role('authenticated', acl.grantee, 'USAGE')
        END
      )
  ) INTO v_alternate_column_grant;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
    ) AS acl
    WHERE c.oid = 'public.stores'::regclass
      AND acl.grantee = 'authenticated'::regrole
      AND acl.privilege_type = 'INSERT'
  ) INTO v_direct_authenticated_grant;

  IF v_alternate_table_grant OR v_alternate_column_grant THEN
    RAISE EXCEPTION
      'stores_insert_alternate_grant_found: inspect PUBLIC, inherited roles, and column ACLs before proceeding';
  END IF;

  IF NOT v_direct_authenticated_grant THEN
    RAISE EXCEPTION
      'expected_direct_authenticated_insert_grant_not_found: refresh privilege baseline before proceeding';
  END IF;
END;
$stores_insert_preflight$;

-- This revokes only the known direct authenticated table grant. The preflight
-- rejects PUBLIC/inherited grants and any column-level INSERT grant, rather
-- than silently leaving an alternate insert route or revoking shared grants.
REVOKE INSERT ON TABLE public.stores FROM authenticated;

-- Companion test assertion: supabase/tests/140_account_access_store_gate.test.sql
-- expects SQLSTATE 42501 / "permission denied for table stores" after this revoke.
-- Keep the ACL change and that assertion in the same reviewed release change set.

-- Verify effective table and per-column privileges are now absent. This checks
-- inherited grants too; it is not merely a catalog ACL-text inspection.
DO $stores_insert_postflight$
DECLARE
  v_column_name text;
BEGIN
  IF pg_catalog.has_table_privilege('authenticated', 'public.stores', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated_still_has_effective_stores_insert';
  END IF;

  FOR v_column_name IN
    SELECT a.attname
    FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = 'public.stores'::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    IF pg_catalog.has_column_privilege(
      'authenticated', 'public.stores', v_column_name, 'INSERT'
    ) THEN
      RAISE EXCEPTION
        'authenticated_still_has_effective_stores_column_insert: %',
        v_column_name;
    END IF;
  END LOOP;
END;
$stores_insert_postflight$;

COMMIT;

-- Refresh PostgREST function discovery after a FUTURE approved application.
NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- REVIEW / TEST GATE BEFORE ANY APPLICATION
-- =============================================================================
-- A. Verify private is not in Supabase Data API exposed schemas.
-- B. Verify the proposed legacy compatibility replacement preserves the
--    exact signature/UUID result and all deployed callers (including direct
--    UPDATE paths) have been inventoried; test exact replay and conflicts.
-- C. Confirm name maximum 160 is reflected in the approved RPC contract.
-- D. Confirm onboarding_completed=true means first-run setup completed only;
--    it must not be treated as proof that opening Outbox events have synced.
-- E. Test with authenticated sessions:
--    0. Inspect pg_class.relacl and pg_attribute.attacl using aclexplode;
--       identify PUBLIC (grantee OID 0), authenticated, and every role for
--       which pg_has_role('authenticated', role_oid, 'USAGE') is true.
--       Include transitive memberships and grant options. The preflight must
--       abort on any alternate table or column INSERT grant.
--    0a. After REVOKE, has_table_privilege and has_column_privilege must both
--        report no effective INSERT for authenticated. Test direct INSERT
--        denial through the Data API as well as SQL role simulation.
--    0b. Confirm both SECURITY DEFINER RPCs, owned by postgres, still insert.
--    0c. Full exact-commit repository inventory and deployed-client/release
--        inventory confirms no supported consumer depends on direct
--        INSERT/upsert. Record every hit and classify SELECT/UPDATE/RPC use.
--    0d. Confirm stores_owner_insert remains present; do not confuse RLS policy
--        existence with table/column INSERT privileges.
--    1. New account/no memberships -> created; same store UUID; YER; one owner.
--    2. Exact same key + IDs + payload + protocol -> replayed, no new rows.
--    3. Same key with changed store UUID, name, activity, boolean, or protocol
--       -> rejected; original request/store/membership remain unchanged.
--    4. Existing owner, manager, or cashier membership -> new request rejected.
--    5. Any inactive/suspended/cancelled membership row -> requires review;
--       no second store, role change, or membership reactivation.
--    6. Existing owned store with missing/inactive membership -> requires review.
--    7. Legacy RPC first call creates one store; exact retry returns same UUID.
--    8. Legacy RPC changed settings, extra membership, inactive membership, or
--       ambiguous owned stores -> requires review; no new store is created.
--    9. Store UUID already belongs to another user -> generic conflict only.
--   10. Replay after owner membership suspension/removal -> recovery error;
--       no membership is silently recreated.
--   11. Two concurrent requests for one user with different keys -> serialized;
--       only one can create a store across both RPC entry points.
--   12. Two concurrent identical requests -> one created, one replayed.
--   13. Session/account access denied -> no writes on either RPC.
-- F. Verify the trigger creates exactly one active owner membership.
-- G. Verify no products, debts, cash, or opening Outbox data are created here.
-- H. Verify PostgREST sees only the public wrapper, not private implementation.
-- I. Verify in Dashboard -> Settings -> API -> Data API that private is not
--    listed under Exposed schemas; verify only the public wrapper is exposed.
-- J. Do not generate an official file until local migration files, the
--    linked CLI migration list, and the authoritative live ledger are fully
--    reconciled. Current recorded mismatch: 51 committed SQL files
--    locally (latest supabase/migrations/202612090014_phase6_employee_payroll_ledger.sql) versus prior read-only live audit
--    of 59 applied migrations (latest 20261209123050). Resolve missing/divergent
--    history explicitly; never fabricate timestamps or mark migrations applied
--    merely to make the lists match.
-- K. Verify CLI presence/version and command syntax in the project workspace:
--    supabase --version, then supabase migration new --help.
--    If CLI is absent, stop; do not invent a migration filename. After history
--    reconciliation, generate only with
--    supabase migration new phase10_cloud_link_rpc. Do not apply/push it.
-- L. Run Supabase security/performance advisors and database tests only after
--    a separately approved application to an isolated non-production database.
--
-- =============================================================================
-- ROLLBACK PLAN — REVIEW ONLY; DO NOT RUN NOW
-- =============================================================================
-- Only after confirming no application code calls this RPC and no link records
-- must be retained:
--
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.link_pending_store_for_current_user(
--   uuid, uuid, text, text, boolean, integer
-- );
-- DROP FUNCTION IF EXISTS private.link_pending_store_for_current_user_impl(
--   uuid, uuid, text, text, boolean, integer
-- );
-- DROP TABLE IF EXISTS private.store_link_requests;
-- DROP SCHEMA private RESTRICT;
--
-- Restore the exact legacy function body observed in the live database before
-- this draft's proposed replacement. This preserves the original signature,
-- UUID return, SECURITY DEFINER, search_path, owner, and EXECUTE grant.
-- CREATE OR REPLACE preserves the existing function identity/dependencies.
-- CREATE OR REPLACE FUNCTION public.create_store_for_current_user(
--   p_name text,
--   p_activity text,
--   p_prevent_negative_stock boolean DEFAULT true
-- )
-- RETURNS uuid
-- LANGUAGE plpgsql
-- SECURITY DEFINER
-- SET search_path TO 'pg_catalog', 'public'
-- AS $function$
-- declare
--   v_user_id uuid := auth.uid();
--   v_store_id uuid;
-- begin
--   if v_user_id is null then
--     raise exception 'يجب تسجيل الدخول أولاً' using errcode = '42501';
--   end if;
--   if not public.is_current_user_account_allowed() then
--     raise exception 'account_access_denied' using errcode = '42501';
--   end if;
--   if p_name is null or length(trim(p_name)) < 2 then
--     raise exception 'اسم المحل غير صالح' using errcode = '22023';
--   end if;
--   if p_activity is null or p_activity not in
--     ('grocery','electronics','clothing','perfume','household','wholesale','mixed') then
--     raise exception 'نوع النشاط غير صالح' using errcode = '22023';
--   end if;
--
--   insert into public.stores (
--     owner_user_id,name,activity,prevent_negative_stock,
--     onboarding_completed,currency_code
--   ) values (
--     v_user_id,trim(p_name),p_activity,
--     coalesce(p_prevent_negative_stock,true),true,'YER'
--   )
--   returning id into v_store_id;
--
--   return v_store_id;
-- end;
-- $function$;
--
-- ALTER FUNCTION public.create_store_for_current_user(text, text, boolean)
--   OWNER TO postgres;
-- REVOKE ALL ON FUNCTION public.create_store_for_current_user(text, text, boolean)
--   FROM PUBLIC, anon;
-- GRANT EXECUTE ON FUNCTION public.create_store_for_current_user(text, text, boolean)
--   TO authenticated;
--
-- Restore the prior direct authenticated grant only if no new PUBLIC,
-- inherited-role, or column-level INSERT grant has appeared since migration.
-- This avoids accidentally masking privilege drift during rollback.
-- DO $rollback_stores_insert_guard$
-- DECLARE
--   v_alternate_table_grant boolean;
--   v_alternate_column_grant boolean;
--   v_authenticated_table_grant boolean;
-- BEGIN
--   SELECT EXISTS (
--     SELECT 1
--     FROM pg_catalog.pg_class AS c
--     CROSS JOIN LATERAL pg_catalog.aclexplode(
--       COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
--     ) AS acl
--     WHERE c.oid = 'public.stores'::regclass
--       AND acl.privilege_type = 'INSERT'
--       AND acl.grantee <> 'authenticated'::regrole
--       AND (
--         acl.grantee = 0
--         OR pg_catalog.pg_has_role('authenticated', acl.grantee, 'USAGE')
--       )
--   ) INTO v_alternate_table_grant;
--
--   SELECT EXISTS (
--     SELECT 1
--     FROM pg_catalog.pg_class AS c
--     JOIN pg_catalog.pg_attribute AS a
--       ON a.attrelid = c.oid
--      AND a.attnum > 0
--      AND NOT a.attisdropped
--     CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS acl
--     WHERE c.oid = 'public.stores'::regclass
--       AND acl.privilege_type = 'INSERT'
--       AND (
--         acl.grantee = 0
--         OR acl.grantee = 'authenticated'::regrole
--         OR pg_catalog.pg_has_role('authenticated', acl.grantee, 'USAGE')
--       )
--   ) INTO v_alternate_column_grant;
--
--   SELECT EXISTS (
--     SELECT 1
--     FROM pg_catalog.pg_class AS c
--     CROSS JOIN LATERAL pg_catalog.aclexplode(
--       COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))
--     ) AS acl
--     WHERE c.oid = 'public.stores'::regclass
--       AND acl.grantee = 'authenticated'::regrole
--       AND acl.privilege_type = 'INSERT'
--   ) INTO v_authenticated_table_grant;
--
--   IF v_alternate_table_grant OR v_alternate_column_grant
--      OR v_authenticated_table_grant THEN
--     RAISE EXCEPTION
--       'rollback_stores_insert_acl_drift: inspect ACLs before restoring direct grant';
--   END IF;
-- END;
-- $rollback_stores_insert_guard$;
--
-- GRANT INSERT ON TABLE public.stores TO authenticated;
-- COMMIT;
--
-- The rollback intentionally restores the former direct-INSERT capability and
-- legacy RPC behavior, including their prior limitations. It does not delete
-- stores or owner memberships created by the new RPC. Any such rows require a
-- separate reviewed data-recovery plan; never cascade-delete stores or
-- financial data as part of schema rollback.
-- =============================================================================
