#!/usr/bin/env bash
# Stops the app and worker that e2e/reset.sh started.
OUT="${E2E_OUT:-$(cd "$(dirname "$0")" && pwd)/.out}"
for name in app worker staging; do
  if [ -f "$OUT/$name.pid" ]; then
    pid="$(cat "$OUT/$name.pid")"
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 40); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    kill -9 "$pid" 2>/dev/null || true
    rm -f "$OUT/$name.pid"
  fi
done
exit 0
