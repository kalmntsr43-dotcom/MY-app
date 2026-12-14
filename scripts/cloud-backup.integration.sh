#!/usr/bin/env bash
# CI-only isolated PostgreSQL restore drill. Never use production credentials.
set -euo pipefail
umask 077
script="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/cloud-backup.sh"
for tool in pg_config age age-keygen openssl; do command -v "$tool" >/dev/null; done
export PATH="$(pg_config --bindir):$PATH"
work="$(mktemp -d)"
cleanup() {
  pg_ctl -D "$work/db" -m immediate stop >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT
# Ignore any inherited connection configuration. Both databases are disposable.
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGPASSWORD PGPASSFILE PGOPTIONS PGSSLCERT PGSSLKEY PGSSLCRL PGSSLCRLDIR
export PGHOST=localhost PGPORT=55432 PGUSER="$(id -un)" PGDATABASE=postgres
export PGSSLMODE=verify-full PGSSLROOTCERT="$work/server.crt"
export BACKUP_EXPECTED_HOST=localhost BACKUP_DIR="$work/archives"
mkdir "$BACKUP_DIR"
initdb -D "$work/db" --auth=trust --no-locale >/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext 'subjectAltName=DNS:localhost' -keyout "$work/server.key" -out "$work/server.crt" >/dev/null 2>&1
chmod 600 "$work/server.key"
# Use a private Unix socket directory: the runner user need not have write
# access to the distribution's default /var/run/postgresql directory.
if ! pg_ctl -D "$work/db" -l "$work/postgres.log" -o "-h 127.0.0.1 -k $work -p 55432 -c ssl=on -c ssl_cert_file=$work/server.crt -c ssl_key_file=$work/server.key" -w start; then
  echo 'Isolated PostgreSQL startup failed; synthetic server diagnostics:' >&2
  if [[ -f "$work/postgres.log" ]]; then cat "$work/postgres.log" >&2; fi
  exit 1
fi
createdb source_drill
createdb restored_drill
export PGDATABASE=source_drill
psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE shop (id text PRIMARY KEY);
CREATE TABLE invoice (id text PRIMARY KEY, shop_id text NOT NULL REFERENCES shop(id), amount integer NOT NULL CHECK(amount >= 0));
INSERT INTO shop VALUES ('shop-a'), ('shop-b');
INSERT INTO invoice VALUES ('invoice-a','shop-a',725), ('invoice-b','shop-b',190);
-- Roles are cluster-global and deliberately provisioned in the isolated test
-- cluster before restoring database-level grants and RLS policies.
CREATE ROLE drill_shop_a NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE drill_shop_b NOLOGIN NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO drill_shop_a, drill_shop_b;
GRANT SELECT ON invoice TO drill_shop_a, drill_shop_b;
ALTER TABLE invoice ENABLE ROW LEVEL SECURITY;
CREATE POLICY shop_a_only ON invoice FOR SELECT TO drill_shop_a USING (shop_id='shop-a');
CREATE POLICY shop_b_only ON invoice FOR SELECT TO drill_shop_b USING (shop_id='shop-b');
SQL
age-keygen -o "$work/identity.txt" 2>/dev/null
export BACKUP_AGE_RECIPIENT="$(age-keygen -y "$work/identity.txt")"
bash "$script"
archive=("$BACKUP_DIR"/backup-*)
[[ ${#archive[@]} == 1 && -d "${archive[0]}" ]]
(cd "${archive[0]}" && sha256sum --check SHA256SUMS)
# A separate empty database receives the decrypted archive. No plaintext dump on disk.
age --decrypt -i "$work/identity.txt" "${archive[0]}/database.dump.age" | pg_restore --exit-on-error --dbname=restored_drill
query="SELECT string_agg(id||':'||shop_id||':'||amount,',' ORDER BY id) FROM invoice"
source_rows="$(psql -X -At -v ON_ERROR_STOP=1 -c "$query")"
restored_rows="$(PGDATABASE=restored_drill psql -X -At -v ON_ERROR_STOP=1 -c "$query")"
[[ "$source_rows" == 'invoice-a:shop-a:725,invoice-b:shop-b:190' && "$restored_rows" == "$source_rows" ]]
[[ "$(PGDATABASE=restored_drill psql -X -At -c "SELECT relrowsecurity FROM pg_class WHERE oid='invoice'::regclass")" == t ]]
[[ "$(PGDATABASE=restored_drill psql -X -At -c "SELECT count(*) FROM pg_policies WHERE tablename='invoice' AND policyname='shop_a_only'")" == 1 ]]
[[ "$(PGDATABASE=restored_drill psql -X -At -c "SELECT count(*) FROM pg_constraint WHERE conrelid='invoice'::regclass AND contype='f'")" == 1 ]]
# Validate behavior under actual non-owner roles, not merely policy metadata.
for database in source_drill restored_drill; do
  [[ "$(PGDATABASE="$database" psql -X -At -v ON_ERROR_STOP=1 -c "SET ROLE drill_shop_a; SELECT id FROM invoice ORDER BY id" | tail -n 1)" == invoice-a ]]
  [[ "$(PGDATABASE="$database" psql -X -At -v ON_ERROR_STOP=1 -c "SET ROLE drill_shop_b; SELECT id FROM invoice ORDER BY id" | tail -n 1)" == invoice-b ]]
  [[ "$(PGDATABASE="$database" psql -X -At -v ON_ERROR_STOP=1 -c "SET ROLE drill_shop_a; SELECT count(*) FROM invoice WHERE shop_id='shop-b'" | tail -n 1)" == 0 ]]
  [[ "$(PGDATABASE="$database" psql -X -At -v ON_ERROR_STOP=1 -c "SET ROLE drill_shop_b; SELECT count(*) FROM invoice WHERE shop_id='shop-a'" | tail -n 1)" == 0 ]]
  [[ "$(PGDATABASE="$database" psql -X -At -v ON_ERROR_STOP=1 -c "SELECT has_table_privilege('drill_shop_a','invoice','UPDATE') OR has_table_privilege('drill_shop_b','invoice','UPDATE')")" == f ]]
done
echo 'PASS: real TLS PostgreSQL dump, age encryption/decryption, checksum, isolated restore, invoice IDs, amounts, foreign key and RLS policy; two non-owner roles see only their own invoices before and after restore. Synthetic data only.'
