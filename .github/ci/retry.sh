#!/usr/bin/env bash
set -euo pipefail
log=$(mktemp)
trap 'rm -f "$log"' EXIT
for delay in 30 90 180 0; do
  if "$@" 2>&1 | tee "$log"; then
    exit 0
  else
    status=$?
  fi
  if (( delay == 0 )) || ! grep -Eiq 'status code (408|429|5[0-9]{2})|Too Many Requests|HTTP[/ 0-9.]+ (408|429|5[0-9]{2})|connection (reset|timed out)|read timed out|temporary failure in name resolution|ETIMEDOUT|ECONNRESET|EAI_AGAIN' "$log"; then
    exit "$status"
  fi
  echo "::warning::网络请求失败，等待 $delay 秒后重试"
  sleep "$delay"
done
