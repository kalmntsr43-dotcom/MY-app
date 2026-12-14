#!/usr/bin/env bash
# Synthetic failure-path tests; no actual database, encryption, or cloud I/O.
set -euo pipefail
script="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/cloud-backup.sh"
bash -n "$script"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin" "$work/backups"
cat > "$work/bin/pg_dump" <<'MOCK'
#!/usr/bin/env bash
[[ "$PGOPTIONS" == '-c default_transaction_read_only=on' ]] || exit 5
printf 'synthetic-dump'
[[ "${DUMP_FAIL:-0}" == 0 ]]
MOCK
cat > "$work/bin/age" <<'MOCK'
#!/usr/bin/env bash
[[ "$1" == --recipient && "$3" == --output ]] || exit 6
cat >/dev/null
printf 'synthetic-encrypted-placeholder' > "$4"
[[ "${AGE_FAIL:-0}" == 0 ]]
MOCK
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" PGHOST=example.invalid BACKUP_EXPECTED_HOST=example.invalid PGUSER=synthetic PGDATABASE=postgres PGSSLMODE=verify-full BACKUP_DIR="$work/backups" BACKUP_AGE_RECIPIENT=age1synthetic
unset PGHOSTADDR PGSERVICE DUMP_FAIL AGE_FAIL
bash "$script"
archive=("$BACKUP_DIR"/backup-*)
[[ ${#archive[@]} == 1 && -d "${archive[0]}" ]]
(cd "${archive[0]}" && sha256sum --check SHA256SUMS && grep -qx 'restore_verified=false' manifest.txt)
[[ $(stat -c '%a' "${archive[0]}") == 700 ]]
fail() {
  if env "$@" bash "$script"; then echo 'unexpected success' >&2; exit 1; fi
  [[ $(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d | wc -l) == 1 ]]
  (cd "${archive[0]}" && sha256sum --check --status SHA256SUMS)
}
fail DUMP_FAIL=1
fail AGE_FAIL=1
fail PGHOST=other.invalid
fail PGHOSTADDR=127.0.0.1
fail 'PGDATABASE=host=other.invalid dbname=postgres'
fail PGSSLMODE=require
fail BACKUP_AGE_RECIPIENT=
fail BACKUP_DIR="$(dirname "$script")"
echo 'PASS: synthetic backup publication and eight fail-closed scenarios; no real encryption or database tested.'
