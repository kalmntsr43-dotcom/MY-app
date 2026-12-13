-- E13 candidate: optional metadata only. Do not apply to hosted production.
begin;
alter table public.debts add column if not exists note text;
alter table public.debts add constraint debts_note_length_check check (note is null or length(note) between 1 and 500);

-- Reuse the existing opening-debt financial RPC, including its role and replay guards.
-- A named RPC prevents older servers from silently acknowledging unsupported metadata.
create function public.apply_opening_debt_note_sync_event(
  p_store_id uuid, p_event_key text, p_party_type text, p_party_local_id uuid, p_debt jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_result jsonb;
  v_note text;
  v_id uuid;
  v_saved_note text;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;
  if not public.is_store_manager_or_owner(p_store_id) then raise exception 'store_manager_required'; end if;
  if jsonb_typeof(p_debt->'note') is distinct from 'string' then raise exception 'invalid_debt_note'; end if;
  v_note := p_debt->>'note';
  if length(v_note) not between 1 and 500 or btrim(v_note)='' then raise exception 'invalid_debt_note'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store_id::text || ':opening-debt-note:' || p_event_key,0));
  v_result := public.apply_opening_debt_sync_event(p_store_id,p_event_key,p_party_type,p_party_local_id,p_debt);
  v_id := (v_result->>'remoteId')::uuid;
  select note into v_saved_note from public.debts where store_id=p_store_id and id=v_id for update;
  if not found then raise exception 'opening_debt_note_target_missing'; end if;
  if v_saved_note is null then
    update public.debts set note=v_note where store_id=p_store_id and id=v_id;
  elsif v_saved_note is distinct from v_note then
    raise exception 'opening_debt_note_mismatch';
  end if;
  return v_result;
end;
$$;
revoke all on function public.apply_opening_debt_note_sync_event(uuid,text,text,uuid,jsonb) from public, anon;
grant execute on function public.apply_opening_debt_note_sync_event(uuid,text,text,uuid,jsonb) to authenticated;
commit;
