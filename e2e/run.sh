#!/usr/bin/env bash
# Runs the browser walkthroughs, each against a fresh database.
#
#   e2e/run.sh           build, then all eight
#   e2e/run.sh 06        only the one whose name starts with 06
#   E2E_SKIP_BUILD=1 e2e/run.sh
#
# Set E2E_DATABASE_URL to a database whose name ends in _e2e (it is dropped and
# recreated). Exits non-zero if any check fails.
set -uo pipefail
cd "$(dirname "$0")/.."
only="${1:-}"
[ "${E2E_SKIP_BUILD:-}" = "1" ] || npm run build || exit 1

failed=0
run() {
  local seed="$1"; shift
  local wanted=()
  for script in "$@"; do
    if [ -z "$only" ] || [[ "$script" == "$only"* ]]; then wanted+=("$script"); fi
  done
  [ ${#wanted[@]} -eq 0 ] && return
  # The first-run pair shares one database: 02 carries on where 01 stops.
  if [ "$seed" = "empty" ] && [ ${#wanted[@]} -lt $# ] && [[ "${wanted[0]}" != 01* ]]; then wanted=("$@"); fi
  e2e/reset.sh $([ "$seed" = "seed" ] && echo seed) || { failed=1; return; }
  for script in "${wanted[@]}"; do
    echo; echo "== $script"
    node "e2e/$script" || failed=1
  done
}

run empty 01-first-run.mjs 02-projects-and-portal.mjs
run seed 03-sales.mjs
run seed 04-finance.mjs
run seed 05-employee.mjs
run seed 06-go-live.mjs
run seed 07-automations-api.mjs
run seed 08-projects-complete.mjs
e2e/stop.sh
echo
[ "$failed" -eq 0 ] && echo "All walkthroughs passed." || echo "Some walkthrough checks failed."
exit "$failed"
