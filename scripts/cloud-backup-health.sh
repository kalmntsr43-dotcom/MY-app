#!/usr/bin/env bash
# Read-only health check. No database access, deletion or network transfer.
set -euo pipefail
export LC_ALL=C
: "${BACKUP_DIR:?Set the approved backup directory}"
[[ -d "$BACKUP_DIR" && ! -L "$BACKUP_DIR" ]] || { echo 'Backup destination unavailable' >&2; exit 1; }
shopt -s nullglob
archives=("$BACKUP_DIR"/backup-*)
(("${#archives[@]}" > 0)) || { echo 'No published backup' >&2; exit 1; }
# Names contain a UTC timestamp, so C-locale lexical order is chronological.
latest="${archives[${#archives[@]}-1]}"
name="${latest##*/}"
[[ "$name" =~ ^backup-([0-9]{8}T[0-9]{6}Z)-[A-Za-z0-9]+$ && -d "$latest" && ! -L "$latest" ]] || { echo 'Invalid latest archive' >&2; exit 1; }
stamp="${BASH_REMATCH[1]}"
iso="${stamp:0:4}-${stamp:4:2}-${stamp:6:2}T${stamp:9:2}:${stamp:11:2}:${stamp:13:2}Z"
created="$(date -u -d "$iso" +%s)"
now="$(date -u +%s)"
# Daily cadence + 3 hours grace; never treat a future timestamp as healthy.
((created <= now && now-created <= 27*3600)) || { echo 'Latest backup is stale or future-dated' >&2; exit 1; }
for file in database.dump.age SHA256SUMS manifest.txt; do
  [[ -f "$latest/$file" && ! -L "$latest/$file" && -s "$latest/$file" ]] || { echo 'Latest backup is incomplete' >&2; exit 1; }
done
# Check precisely the expected file. Do not interpret arbitrary manifest paths.
expected="$(cat "$latest/SHA256SUMS")"
[[ "$expected" =~ ^[a-f0-9]{64}[[:space:]][[:space:]]database\.dump\.age$ ]] || { echo 'Invalid checksum manifest' >&2; exit 1; }
actual="$(sha256sum -- "$latest/database.dump.age")"
[[ "${actual:0:64}" == "${expected:0:64}" ]] || { echo 'Latest backup checksum mismatch' >&2; exit 1; }
grep -Fxq "created_utc=$stamp" "$latest/manifest.txt" || { echo 'Archive timestamp mismatch' >&2; exit 1; }
grep -Fxq 'format=postgres-custom-age' "$latest/manifest.txt" || { echo 'Archive format mismatch' >&2; exit 1; }
printf 'PASS: recent archive checksum verified; restoration not verified by this check.\n'
