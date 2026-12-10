-- Phase 1 follow-up: redact internal cost/valuation fields from incremental sync.
-- Snapshot bootstrap and incremental change feed must enforce the same role boundary.
begin;

create or replace function public.read_store_changes(
  p_store_id uuid,
  p_after_revision bigint default 0,
  p_transaction_limit integer default 50
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_current_revision bigint := 0;
  v_next_revision bigint;
  v_transactions jsonb;
  v_has_more boolean;
  v_manager_access boolean;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if p_store_id is null or not public.is_store_member(p_store_id) then
    raise exception 'store_access_denied' using errcode = '42501';
  end if;
  if p_after_revision is null or p_after_revision < 0
     or p_transaction_limit is null or p_transaction_limit not between 1 and 100 then
    raise exception 'invalid_store_changes_cursor' using errcode = '22023';
  end if;

  v_manager_access := public.is_store_manager_or_owner(p_store_id);

  select coalesce(s.revision, 0) into v_current_revision
  from (select 1) seed
  left join public.store_sync_state s on s.store_id = p_store_id;

  with page as (
    select t.store_id,t.revision,t.transaction_id,t.committed_at
    from public.store_sync_transactions t
    where t.store_id=p_store_id and t.revision>p_after_revision
    order by t.revision
    limit p_transaction_limit
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'revision',p.revision,
        'transaction_id',p.transaction_id,
        'committed_at',p.committed_at,
        'changes',(
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'sequence_no',c.sequence_no,
              'entity_type',c.entity_type,
              'entity_id',c.entity_id,
              'operation',c.operation,
              'row_data',
                case when v_manager_access then c.row_data
                else
                  (c.row_data - array[
                    'last_known_cost','stock_value','unit_cost','cost',
                    'cost_known','cost_impact'
                  ]) || jsonb_build_object(
                    'last_known_cost',0,
                    'stock_value',0,
                    'unit_cost',0,
                    'cost',0,
                    'cost_known',false,
                    'cost_impact',0
                  )
                end
            ) order by c.sequence_no
          ),'[]'::jsonb)
          from public.store_sync_change_log c
          where c.store_id=p.store_id and c.revision=p.revision
        )
      ) order by p.revision
    ),'[]'::jsonb),
    coalesce(max(p.revision),p_after_revision)
  into v_transactions,v_next_revision
  from page p;

  select exists (
    select 1 from public.store_sync_transactions t
    where t.store_id=p_store_id and t.revision>v_next_revision
  ) into v_has_more;

  return jsonb_build_object(
    'store_id',p_store_id,
    'after_revision',p_after_revision,
    'next_revision',v_next_revision,
    'current_revision',v_current_revision,
    'transactions',v_transactions,
    'has_more',v_has_more
  );
end;
$$;

alter function public.read_store_changes(uuid,bigint,integer) owner to postgres;
revoke all on function public.read_store_changes(uuid,bigint,integer) from public, anon;
grant execute on function public.read_store_changes(uuid,bigint,integer) to authenticated;

commit;
notify pgrst, 'reload schema';
