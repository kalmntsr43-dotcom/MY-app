#!/usr/bin/env bash
# Operator-run only. No production writes, uploads, scheduling or retention deletions.
set -euo pipefail
umask 077

: "${PGHOST:?Set the approved database host}"
: "${PGUSER:?Set the approved database login}"
: "${PGDATABASE:?Set the approved database name}"
: "${BACKUP_EXPECTED_HOST:?Set the independently verified source host}"
: "${BACKUP_DIR:?Set a private backup directory outside the repository}"
: "${BACKUP_AGE_RECIPIENT:?Set the approved age public recipient}"

[[ "$PGHOST" == "$BACKUP_EXPECTED_HOST" ]] || { echo 'Unexpected source host' >&2; exit 1; }
# Prevent libpq connection-string or host-address overrides of the checked host.
[[ "$PGHOST" =~ ^[A-Za-z0-9.-]+$ && "$PGDATABASE" =~ ^[A-Za-z0-9_-]+$ && -z "${PGHOSTADDR:-}" && -z "${PGSERVICE:-}" ]] || { echo 'Unsafe connection override' >&2; exit 1; }
export PGOPTIONS='-c default_transaction_read_only=on'
[[ "${PGSSLMODE:-}" == verify-full ]] || { echo 'PGSSLMODE must be verify-full' >&2; exit 1; }
[[ "$BACKUP_AGE_RECIPIENT" == age1* ]] || { echo 'An age public recipient is required' >&2; exit 1; }
for tool in pg_dump age sha256sum realpath mktemp; do
  command -v "$tool" >/dev/null || { echo "Missing required tool: $tool" >&2; exit 1; }
done

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
destination="$(realpath -e -- "$BACKUP_DIR")"
[[ -d "$destination" ]] || { echo 'Backup destination must already exist' >&2; exit 1; }
case "$destination/" in "$repo_root/"*) echo 'Backup destination must be outside the repository' >&2; exit 1;; esac

stage="$(mktemp -d "$destination/.incomplete-XXXXXXXX")"
cleanup() { rm -rf -- "$stage"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
suffix="${stage##*-}"
final="$destination/backup-$stamp-$suffix"
[[ ! -e "$final" ]] || { echo 'Backup output already exists' >&2; exit 1; }

# One pg_dump transaction provides a consistent database snapshot. Only encrypted
# bytes go to disk. A nonzero exit from either process prevents publication.
# libpq obtains credentials from the operator's approved environment/passfile.
pg_dump --format=custom --no-password --lock-wait-timeout=10000 |
  age --recipient "$BACKUP_AGE_RECIPIENT" --output "$stage/database.dump.age"
[[ -s "$stage/database.dump.age" ]] || { echo 'Empty encrypted output' >&2; exit 1; }
(
  cd -- "$stage"
  sha256sum database.dump.age > SHA256SUMS
  sha256sum --check --status SHA256SUMS
  printf 'created_utc=%s\nformat=postgres-custom-age\nrestore_verified=false\n' "$stamp" > manifest.txt
)
# Publish only after both processes and the checksum succeed. No old backup is removed.
mv -T -- "$stage" "$final"
printf 'Encrypted database archive created (restore NOT verified): %s\n' "$final"
