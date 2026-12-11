begin;
create schema if not exists stage5_private;
revoke all on schema stage5_private from public, anon, authenticated;
create table stage5_private.legacy_review_cases (
 id uuid primary key default gen_random_uuid(),
 store_id uuid not null references public.stores(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 request_key uuid not null,
 archive_checksum text not null check (archive_checksum ~ '^[0-9a-f]{64}$'),
 source_exported_at timestamptz not null,
 snapshot_revision bigint not null check (snapshot_revision >= 0),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now() + interval '7 days'),
 unique(store_id, owner_id, request_key),
 unique(store_id, owner_id, archive_checksum, snapshot_revision)
);
alter table stage5_private.legacy_review_cases enable row level security;
revoke all on stage5_private.legacy_review_cases from public,anon,authenticated;
-- Every accepted retry key, including aliases after reload, is immutable.
create table stage5_private.legacy_review_requests (
 store_id uuid not null,
 owner_id uuid not null,
 request_key uuid not null,
 case_id uuid not null references stage5_private.legacy_review_cases(id) on delete cascade,
 primary key(store_id,owner_id,request_key)
);
alter table stage5_private.legacy_review_requests enable row level security;
revoke all on stage5_private.legacy_review_requests from public,anon,authenticated;

-- Review registration only: no archive rows enter authoritative tables.
-- Neither this receipt nor client-supplied hashes authorize import or sync.
create function public.register_legacy_review_case(
 p_store_id uuid,p_request_key uuid,p_archive_checksum text,
 p_source_exported_at timestamptz,p_snapshot_revision bigint
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare
 v_user uuid := auth.uid();
 v_revision bigint;
 v_case stage5_private.legacy_review_cases%rowtype;
begin
 if v_user is null or not exists(
   select 1 from public.store_memberships m
   where m.store_id=p_store_id and m.user_id=v_user and m.role='owner' and m.status='active'
 ) or not exists(select 1 from public.get_my_account_access() a where a.is_allowed) then
  raise exception 'legacy_review_owner_required' using errcode='42501';
 end if;
 if p_request_key is null or p_archive_checksum is null or p_archive_checksum !~ '^[0-9a-f]{64}$'
 or p_source_exported_at is null or p_source_exported_at>now()+interval '5 minutes'
 or p_snapshot_revision is null or p_snapshot_revision<0 then
  raise exception 'legacy_review_invalid_manifest' using errcode='22023';
 end if;
 -- Serialize case registration per store without locking business history.
 perform pg_advisory_xact_lock(hashtextextended('stage5-legacy-review:'||p_store_id::text,0));
 select c.* into v_case from stage5_private.legacy_review_requests r
 join stage5_private.legacy_review_cases c on c.id=r.case_id
 where r.store_id=p_store_id and r.owner_id=v_user and r.request_key=p_request_key;
 if found then
  if v_case.archive_checksum<>p_archive_checksum or v_case.source_exported_at<>p_source_exported_at
     or v_case.snapshot_revision<>p_snapshot_revision then
    raise exception 'legacy_review_request_mismatch' using errcode='22023';
  end if;
 else
  select * into v_case from stage5_private.legacy_review_cases
  where store_id=p_store_id and owner_id=v_user and archive_checksum=p_archive_checksum
    and snapshot_revision=p_snapshot_revision;
  if found then
   if v_case.source_exported_at<>p_source_exported_at then
    raise exception 'legacy_review_request_mismatch' using errcode='22023';
   end if;
  else
   select revision into v_revision from public.store_sync_state where store_id=p_store_id for share;
   if not found or v_revision<>p_snapshot_revision then
    raise exception 'legacy_review_refresh_required' using errcode='40001';
   end if;
   insert into stage5_private.legacy_review_cases(store_id,owner_id,request_key,archive_checksum,source_exported_at,snapshot_revision)
    values(p_store_id,v_user,p_request_key,p_archive_checksum,p_source_exported_at,p_snapshot_revision)
    returning * into v_case;
  end if;
 end if;
 if v_case.expires_at<=now() then
   raise exception 'legacy_review_expired' using errcode='22023';
 end if;
 insert into stage5_private.legacy_review_requests(store_id,owner_id,request_key,case_id)
 values(p_store_id,v_user,p_request_key,v_case.id) on conflict do nothing;
 select revision into v_revision from public.store_sync_state where store_id=p_store_id;
 return jsonb_build_object('caseId',v_case.id,'storeId',v_case.store_id,
   'archiveChecksum',v_case.archive_checksum,'snapshotRevision',v_case.snapshot_revision,
   'currentRevision',v_revision,'stale',v_revision is distinct from v_case.snapshot_revision,
   'createdAt',v_case.created_at,'expiresAt',v_case.expires_at,'disposition','hold',
   'allowsImport',false);
end;
$$;
revoke all on function public.register_legacy_review_case(uuid,uuid,text,timestamptz,bigint) from public,anon;
grant execute on function public.register_legacy_review_case(uuid,uuid,text,timestamptz,bigint) to authenticated;
commit;
