-- A server row may be known by different local UUIDs on different devices.
-- Keep local identity unique per device mapping, but do not force one local UUID
-- globally for a remote row. Each device's actual map remains in its own Dexie DB.

begin;

alter table public.sync_entity_mappings
  drop constraint if exists sync_entity_mappings_store_id_entity_type_remote_entity_id_key;

create index if not exists sync_entity_mappings_remote_lookup_idx
  on public.sync_entity_mappings(store_id,entity_type,remote_entity_id);

commit;

notify pgrst, 'reload schema';
