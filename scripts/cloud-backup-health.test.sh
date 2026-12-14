#!/usr/bin/env bash
set -euo pipefail
script="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/cloud-backup-health.sh"
bash -n "$script"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
export BACKUP_DIR="$work/archives"
mkdir "$BACKUP_DIR"
fail() { if bash "$script"; then echo "Unexpected health success: $1" >&2; exit 1; fi; }
fixture() {
  local stamp="$1" suffix="$2"
  local dir="$BACKUP_DIR/backup-$stamp-$suffix"
  mkdir "$dir"
  printf 'synthetic archive' > "$dir/database.dump.age"
  (cd "$dir" && sha256sum database.dump.age > SHA256SUMS)
  printf 'created_utc=%s\nformat=postgres-custom-age\nrestore_verified=false\n' "$stamp" > "$dir/manifest.txt"
}
fail missing
stamp="$(date -u -d '28 hours ago' +%Y%m%dT%H%M%SZ)"
fixture "$stamp" old
fail stale
stamp="$(date -u -d '1 hour ago' +%Y%m%dT%H%M%SZ)"
fixture "$stamp" fresh
latest="$BACKUP_DIR/backup-$stamp-fresh"
bash "$script"
printf 'damaged' >> "$latest/database.dump.age"
fail corrupt
(cd "$latest" && sha256sum database.dump.age > SHA256SUMS)
mv "$latest/manifest.txt" "$work/manifest"
fail incomplete
mv "$work/manifest" "$latest/manifest.txt"
printf '%064d  /etc/passwd\n' 0 > "$latest/SHA256SUMS"
fail unexpected-checksum-path
(cd "$latest" && sha256sum database.dump.age > SHA256SUMS)
printf 'created_utc=20000101T000000Z\nformat=postgres-custom-age\n' > "$latest/manifest.txt"
fail mismatched-date
printf 'created_utc=%s\nformat=postgres-custom-age\n' "$stamp" > "$latest/manifest.txt"
future="$(date -u -d '1 hour' +%Y%m%dT%H%M%SZ)"
fixture "$future" future
fail future
mv "$BACKUP_DIR/backup-$future-future" "$work/future"
ln -s "$latest" "$BACKUP_DIR/backup-$future-link"
fail symlink
rm "$BACKUP_DIR/backup-$future-link"
bash "$script"
echo 'PASS: health monitor accepts recent verified fixture and rejects eight unsafe conditions.'
