#!/usr/bin/env bash
# Wait until an address answers with the version that was just ordered.
#
# ZAD answers "succeeded" as soon as it accepted the order. When it cannot fetch
# the image it only warns, and the old version quietly stays live. So ask the
# site itself. By the clock: a request that hangs also counts, and the next
# deploy waits for this.
#
# Usage: wait-live.sh <name> <address> <version>
set -euo pipefail

name=$1 address=$2 wanted=$3
limit=${WAIT_LIVE_SECONDS:-600}

while true; do
  live=$(curl -fsS --max-time 10 "$address" 2>/dev/null | tr -d '[:space:]"' | head -c 100 || true)
  if [ "$live" = "$wanted" ]; then
    echo "Live: $name $live"
    exit 0
  fi
  [ "$SECONDS" -lt "$limit" ] || break
  sleep 10
done

echo "::error::The $name is not $wanted after $((limit / 60)) minutes, it answers '${live:-nothing}'. The warnings of the deploy step say what ZAD ran into."
exit 1
