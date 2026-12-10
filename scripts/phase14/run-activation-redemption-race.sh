#!/usr/bin/env bash
set -Eeuo pipefail

: "${PHASE14_TEST_DATABASE_URL:?Set a disposable local PHASE14_TEST_DATABASE_URL}"
: "${PHASE14_SESSION_A_USER_ID:?Set a pre-created eligible account UUID for session A}"
: "${PHASE14_SESSION_B_USER_ID:?Set a different pre-created eligible account UUID for session B}"
: "${PHASE14_ACTIVATION_CODE:?Set a pre-created active single-use activation code}"
if [[ "$PHASE14_SESSION_A_USER_ID" == "$PHASE14_SESSION_B_USER_ID" ]]; then
  echo "Session A and B must use different eligible accounts." >&2
  exit 64
fi

root="$(cd "$(dirname "$0")" && pwd)"
output="$(bash "$root/run-two-session.sh" \
  "$root/schedules/activation-redemption-session-a.sql" \
  "$root/schedules/activation-redemption-session-b.sql" 2>&1)" || {
    printf '%s\n' "$output"
    exit 1
  }
printf '%s\n' "$output"

successes="$(printf '%s\n' "$output" | grep -c 'PHASE14_ACTIVATION_RESULT=SUCCESS' || true)"
rejections="$(printf '%s\n' "$output" | grep -c 'PHASE14_ACTIVATION_RESULT=REJECTED' || true)"
if [[ "$successes" -ne 1 || "$rejections" -ne 1 ]]; then
  echo "Expected exactly one successful redemption and one rejected redemption; got success=$successes rejected=$rejections." >&2
  exit 1
fi

final_state="$(psql "$PHASE14_TEST_DATABASE_URL" -XAtq -v ON_ERROR_STOP=1 \
  -v activation_code="$PHASE14_ACTIVATION_CODE" \
  -c "select ((select count(*) from public.activation_codes c where c.code_hash = crypt(:'activation_code', c.code_hash) and c.redeemed_count = 1) = 1 and (select count(*) from public.activation_code_redemptions r join public.activation_codes c on c.id = r.activation_code_id where c.code_hash = crypt(:'activation_code', c.code_hash)) = 1)")"
if [[ "$final_state" != "t" ]]; then
  echo "Activation redemption reconciliation failed: expected redeemed_count=1 and exactly one redemption row." >&2
  exit 1
fi

echo "Activation-code race assertions passed: one winner, one rejection, one durable redemption."
