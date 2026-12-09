-- =============================================================================
-- PHASE 10 / PART 2 — CLOUD STORE LINK RPC
-- REVIEW DRAFT ONLY — NOT A DEPLOYABLE / APPLIED MIGRATION
-- Branch: feature/phase-10-store-onboarding-2026-12-09
-- Design base: 06a74a0ba719d06d668c67b56309079bd718b202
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
--    SECURITY DEFINER and EXECUTE is granted to authenticated. This draft does
--    NOT revoke or replace it because older deployed clients may still depend
--    on it. Before applying, perform a caller/rollout compatibility decision:
--    while the legacy RPC remains callable, it can create stores outside this
--    new idempotency protocol. The new RPC alone cannot enforce a global
--    one-store invariant across both RPC entry points.
-- 5) Current live stores.name constraint caps the value at 160 characters.
--    The design contract states a minimum of two; this draft additionally
--    rejects >160 to match the live constraint and avoid a late CHECK failure.
--    The design document should explicitly record this upper bound before apply.
-- 6) The live migration ledger and committed branch migration directory must
--    be reconciled before assigning a real migration timestamp. Do not infer a
--    timestamp from the branch's last committed filename.
-- 7) Verify in Supabase Dashboard that schema "private" is NOT in Data API's
--    exposed schemas before applying. This draft places the privileged
--    implementation there; only the thin SECURITY INVOKER wrapper is public.
--
-- This draft does not change the historical RPC, existing trigger, RLS
-- policies, onboarding_completed semantics, or any Phase 9 objects.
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
  -- Block active memberships of any role and any existing store owned by
  -- this user, including an owner store whose membership is no longer active.
  IF EXISTS (
       SELECT 1
       FROM public.store_memberships AS m
       WHERE m.user_id = v_user_id
         AND m.status = 'active'
     )
     OR EXISTS (
       SELECT 1
       FROM public.stores AS s
       WHERE s.owner_user_id = v_user_id
     ) THEN
    RAISE EXCEPTION 'store_link_existing_account_association'
      USING ERRCODE = '23505';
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

COMMIT;

-- Refresh PostgREST function discovery after a FUTURE approved application.
NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- REVIEW / TEST GATE BEFORE ANY APPLICATION
-- =============================================================================
-- A. Verify private is not in Supabase Data API exposed schemas.
-- B. Resolve compatibility with the still-callable legacy
--    public.create_store_for_current_user(text,text,boolean) RPC.
-- C. Confirm name maximum 160 is reflected in the approved RPC contract.
-- D. Confirm onboarding_completed=true means first-run setup completed only;
--    it must not be treated as proof that opening Outbox events have synced.
-- E. Test with authenticated sessions:
--    1. New account/no memberships -> created; same store UUID; YER; one owner.
--    2. Exact same key + IDs + payload + protocol -> replayed, no new rows.
--    3. Same key with changed store UUID, name, activity, boolean, or protocol
--       -> rejected; original request/store/membership remain unchanged.
--    4. Existing owner, manager, or cashier active membership -> new request
--       rejected; no second store created.
--    5. Existing owned store with inactive membership -> new request rejected.
--    6. Store UUID already belongs to another user -> generic conflict only.
--    7. Replay after owner membership suspension/removal -> recovery error;
--       no membership is silently recreated.
--    8. Two concurrent requests for one user with different keys -> serialized;
--       only one can create a store.
--    9. Two concurrent identical requests -> one created, one replayed.
--   10. Session/account access denied -> no writes.
-- F. Verify the trigger creates exactly one active owner membership.
-- G. Verify no products, debts, cash, or opening Outbox data are created here.
-- H. Verify PostgREST sees only the public wrapper, not private implementation.
-- I. Run Supabase security/performance advisors and database tests after a
--    separately approved application to a non-production test database.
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
-- COMMIT;
--
-- The rollback does not delete stores or owner memberships created by this RPC.
-- Any such rows require a separate reviewed data-recovery plan; never cascade
-- delete stores or financial data as part of schema rollback.
-- =============================================================================
