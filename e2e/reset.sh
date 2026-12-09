#!/usr/bin/env bash
# Rebuilds the walkthrough database and restarts the app and the worker.
#
#   e2e/reset.sh         an empty database, for the first-run walkthroughs
#   e2e/reset.sh seed    with the demo data from scripts/seed.ts
#
# Needs a built app (npm run build), a PostgreSQL server, and pg_dump and
# pg_restore on the PATH. Only ever touches databases whose names end in _e2e.
# Emails, uploaded files and backups go to e2e/.out, emptied on every reset.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="${E2E_OUT:-$PWD/e2e/.out}"
PORT="${E2E_PORT:-3100}"
export DATABASE_URL="${E2E_DATABASE_URL:-postgres://postgres:postgres@localhost:5432/tde_e2e}"
export STAGING_DATABASE_URL="${DATABASE_URL}_staging"

"$(dirname "$0")/stop.sh"
rm -rf "$OUT"
mkdir -p "$OUT/mail" "$OUT/files" "$OUT/backups" "$OUT/shots"

node e2e/reset-db.mjs "$DATABASE_URL" "$STAGING_DATABASE_URL"

export NODE_ENV=production
export APP_SECRET="walkthrough-secret-0123456789abcdef0123456789"
export APP_URL="http://127.0.0.1:$PORT"
export EMAIL_PROVIDER=file MAIL_DIR="$OUT/mail" EMAIL_FROM="suite@example.test"
export FILES_DRIVER=local FILES_DIR="$OUT/files"
export BACKUP_DRIVER=local BACKUP_DIR="$OUT/backups"
# Always past the backup and reminder hours, so the nightly jobs run as soon as the worker starts.
export BACKUP_HOUR=0 REMINDER_HOUR=0
export WORKER_POLL_MS=1000
# Milestone 6: the walkthrough's webhook receiver and its stand-in for the email
# provider both run on this machine, and a low API rate limit makes the limit testable.
export WEBHOOK_ALLOW_PRIVATE_HOSTS=true
export RESEND_API_URL="http://127.0.0.1:${E2E_STANDIN_PORT:-4311}"
export API_RATE_LIMIT_PER_MINUTE=100
# Milestone 7: the walkthrough plays ClickUp's API on this machine.
export CLICKUP_API_URL="http://127.0.0.1:${E2E_CLICKUP_PORT:-4312}"
# The signing secret the walkthrough uses for the email provider's webhook.
export RESEND_WEBHOOK_SECRET="whsec_d2Fsa3Rocm91Z2gtd2ViaG9vay1zZWNyZXQtMDEyMzQ1Njc4OQ=="

npx tsx scripts/migrate.ts | tail -1
if [ "${1:-}" = "seed" ]; then
  SEED_PASSWORD="demo-password-123" SEED_TIMEZONE="Asia/Karachi" npx tsx scripts/seed.ts | tail -9
fi

nohup node node_modules/next/dist/bin/next start -p "$PORT" -H 127.0.0.1 > "$OUT/app.log" 2>&1 &
echo $! > "$OUT/app.pid"
nohup node --import tsx scripts/worker.ts > "$OUT/worker.log" 2>&1 &
echo $! > "$OUT/worker.pid"

for _ in $(seq 1 60); do
  if curl -fs -o /dev/null "http://127.0.0.1:$PORT/api/health"; then echo "app and worker are up on port $PORT"; exit 0; fi
  sleep 0.5
done
echo "The app did not start. See $OUT/app.log" >&2
exit 1
