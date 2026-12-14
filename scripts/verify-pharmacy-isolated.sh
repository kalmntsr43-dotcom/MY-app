#!/usr/bin/env bash
# Only a schema from the disposable Supabase instance started by this job.
# Never consume the runner's database URL, project credentials or business rows.
set -Eeuo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && -d "${RUNNER_TEMP:?}" ]]
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSWORD
temp="$(mktemp -d "$RUNNER_TEMP/pharm.XXXXXX")"
mkdir -m 755 "$temp/socket"
export PGHOST="$temp/socket"
export PGDATABASE="pharmacy_test_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}"
export PGUSER=postgres PGPORT=5432
[[ "$PGDATABASE" =~ ^pharmacy_test_[0-9]+_[0-9]+$ ]]
source_db=supabase_db_daftar-al-mahall
container="perf10-$PGDATABASE"
docker exec "$source_db" pg_dump -U postgres -d postgres --schema-only --no-owner \
  --no-publications --no-subscriptions -n public -n private -n auth > "$temp/schema.sql"
docker exec "$source_db" psql -XAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select format('create role %I;',rolname) from pg_roles where rolname <> 'postgres' and left(rolname,3) <> 'pg_'" > "$temp/roles.sql"
# The socket is private to the runner and this networkless disposable container.
docker run --rm -d --name "$container" --network none -v "$PGHOST:/var/run/postgresql" \
  -e POSTGRES_DB="$PGDATABASE" -e POSTGRES_PASSWORD="$(openssl rand -hex 24)" postgres:17 \
  -c listen_addresses='' >/dev/null
cleanup() {
  if [[ -n "${server:-}" ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  docker stop "$container" >/dev/null
}
trap cleanup EXIT
for _ in {1..90}; do
  if docker exec "$container" sh -c 'test "$(cat /proc/1/comm)" = postgres' && pg_isready -q; then break; fi
  sleep 1
done
pg_isready
psql -Xq -v ON_ERROR_STOP=1 -f "$temp/roles.sql"
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
create schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pg_trgm with schema extensions;
grant usage on schema extensions to public;
SQL
# Stock PostgreSQL 17 already has the empty public schema. Preserve every
# grant, object and constraint from the source schema, with fail-fast restore.
sed 's/^CREATE SCHEMA public;$/CREATE SCHEMA IF NOT EXISTS public;/' "$temp/schema.sql" \
  | psql -Xq --single-transaction -v ON_ERROR_STOP=1 -f -
bash scripts/test-pharmacy-concurrency.sh
npm install --prefix "$RUNNER_TEMP/perf10-driver" --no-save --package-lock=false pg@8.16.3
export PHARMACY_PG="$RUNNER_TEMP/perf10-driver/node_modules/pg/lib/index.js"
export VITE_SUPABASE_URL=http://127.0.0.1:55439 VITE_SUPABASE_ANON_KEY=local-pharmacy-only
# Track Vite itself so the following browser job can acquire the project lock.
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4174 --strictPort > "$RUNNER_TEMP/pharmacy-vite.log" 2>&1 &
server=$!
curl --retry 30 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:4174/tests/browser/pharmacy.html >/dev/null
node tests/browser/pharmacy-postgres.mjs
