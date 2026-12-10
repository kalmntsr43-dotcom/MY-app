#!/usr/bin/env bash
set -Eeuo pipefail

# Safety-first launcher for two independent PostgreSQL sessions.
# It intentionally accepts only a local disposable database with a reserved name.
: "${PHASE14_TEST_DATABASE_URL:?Set PHASE14_TEST_DATABASE_URL to a disposable local PostgreSQL database URL}"
if [[ "$#" -ne 2 ]]; then
  echo "Usage: $0 <session-a.sql> <session-b.sql>" >&2
  exit 64
fi

session_a="$1"
session_b="$2"
for file in "$session_a" "$session_b"; do
  if [[ ! -f "$file" ]]; then
    echo "SQL session file not found: $file" >&2
    exit 66
  fi
done

command -v psql >/dev/null 2>&1 || {
  echo "psql is required; no database connection was attempted." >&2
  exit 69
}

# Never print the connection URL: it may contain credentials.
# Validate the host from the supplied connection URL, not inet_server_addr().
# A local Docker port-forward can expose a container-private server address even
# though the client connected only to loopback on the runner host.
connection_host="$(python3 -c 'import os, urllib.parse; print(urllib.parse.urlsplit(os.environ["PHASE14_TEST_DATABASE_URL"]).hostname or "")')"
case "$connection_host" in
  localhost|127.*|::1) ;;
  *)
    echo "Refusing non-loopback PostgreSQL URL host '$connection_host'." >&2
    exit 77
    ;;
esac

database_name="$(psql "$PHASE14_TEST_DATABASE_URL" -XAtq -v ON_ERROR_STOP=1 -c "select current_database()")"
if [[ "$database_name" != phase14_test_* ]]; then
  echo "Refusing database '$database_name': name must start with phase14_test_." >&2
  exit 77
fi

tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/phase14-two-session.XXXXXX")"
cleanup() { rm -rf "$tmp_dir"; }
trap cleanup EXIT INT TERM

run_session() {
  local label="$1"
  local file="$2"
  local log="$tmp_dir/$label.log"
  psql "$PHASE14_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "$file" >"$log" 2>&1
}

set +e
run_session session-a "$session_a" &
pid_a=$!
run_session session-b "$session_b" &
pid_b=$!
wait "$pid_a"; status_a=$?
wait "$pid_b"; status_b=$?
set -e

echo "Database: $database_name (client_host=$connection_host)"
echo "Session A exit: $status_a"
cat "$tmp_dir/session-a.log"
echo "Session B exit: $status_b"
cat "$tmp_dir/session-b.log"

if [[ "$status_a" -ne 0 || "$status_b" -ne 0 ]]; then
  echo "Two-session schedule FAILED. Inspect both session logs above." >&2
  exit 1
fi

echo "Both session scripts completed. Scenario assertions must be emitted by the SQL files."
