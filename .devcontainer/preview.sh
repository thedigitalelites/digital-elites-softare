#!/usr/bin/env bash
# Runs a preview copy of the suite, with demo data, inside a GitHub codespace
# (or any machine with Node.js 22 and a PostgreSQL server at DATABASE_URL).
#
# In a codespace everything runs in the one container, PostgreSQL included:
# GitHub's port forwarding reaches a single container reliably, and did not
# reach the app when it shared a second container's network.
#
#   preview.sh setup    install, create the tables, add demo data, build
#   preview.sh start    start the app and the worker in the background
#   preview.sh stop     stop them
#   preview.sh update   after "git pull": install, migrate, rebuild, restart
#   preview.sh status   show the address, the demo sign-ins and what is running
#   preview.sh public   let anyone with the address open it, without a GitHub sign-in
#   preview.sh private  back to only you
#
# It is a preview, not a place for real data: demo accounts share one password,
# emails are written to .mail/ instead of being sent, and files stay on this disk.
# The password is made up when the preview is set up and shown only by "status",
# so a public address does not let a stranger sign in.
set -euo pipefail
cd "$(dirname "$0")/.."

RUN_DIR=".preview"
PORT="${PORT:-3000}"
mkdir -p "$RUN_DIR"
# One password for the demo accounts, made up once and kept out of the repository.
if [ -n "${SEED_PASSWORD:-}" ]; then
  echo "$SEED_PASSWORD" > "$RUN_DIR/demo-password"
elif [ ! -s "$RUN_DIR/demo-password" ]; then
  echo "demo-$(openssl rand -hex 6)" > "$RUN_DIR/demo-password"
fi
DEMO_PASSWORD="$(cat "$RUN_DIR/demo-password")"

# Settings for this copy. Created once; the secret is random and stays here.
if [ ! -f .env ]; then
  {
    echo "# Written by .devcontainer/preview.sh for the preview. Not for real data."
    echo "DATABASE_URL=${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/tde_suite}"
    echo "APP_SECRET=$(openssl rand -hex 32)"
    echo 'NEXT_PUBLIC_APP_NAME="The Digital Elites"'
    echo "EMAIL_PROVIDER=file"
    echo "FILES_DRIVER=local"
  } > .env
fi

# In a codespace the app is reached through GitHub's forwarded address, and
# GitHub's proxy presents requests as coming from localhost.
if [ -n "${CODESPACE_NAME:-}" ]; then
  export APP_URL="https://${CODESPACE_NAME}-${PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  export ALLOWED_ORIGINS="localhost:${PORT},*.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
else
  export APP_URL="${APP_URL:-http://localhost:${PORT}}"
fi
export PORT NEXT_TELEMETRY_DISABLED=1
# A preview holds made-up data, so nobody has to set up an authenticator app to
# look around. Start it with TWO_FACTOR_REQUIRED=true to see the real behaviour.
export TWO_FACTOR_REQUIRED="${TWO_FACTOR_REQUIRED:-false}"

database_url() { grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2-; }

# Commands that need root. The codespace's user has sudo without a password.
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }
as_postgres() { as_root su postgres -c "$1"; }

database_answers() {
  local url="${DATABASE_URL:-$(database_url)}"
  [ -d node_modules/pg ] || return 1
  node -e 'const { Client } = require("pg"); const c = new Client({ connectionString: process.argv[1] }); c.connect().then(() => c.end()).then(() => process.exit(0), () => process.exit(1));' "$url" 2>/dev/null
}

# In a codespace: PostgreSQL inside this container, installed once, started on
# every start, with the password and database the preview's settings expect.
# Elsewhere the database is whatever DATABASE_URL points at.
ensure_database() {
  if [ -z "${CODESPACES:-}" ] && [ -z "${PREVIEW_LOCAL_DB:-}" ]; then return 0; fi
  if database_answers; then return 0; fi
  if ! command -v pg_lsclusters >/dev/null 2>&1; then
    echo "Installing PostgreSQL in this container (about a minute)..."
    # A stale list from an unrelated source must not stop the install.
    as_root apt-get update || echo "Some package lists could not be refreshed. Carrying on."
    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends postgresql
  fi
  as_root service postgresql start
  for _ in $(seq 1 30); do
    if as_postgres "psql -tAc 'select 1'" >/dev/null 2>&1; then break; fi
    sleep 1
  done
  # Safe to repeat: the same password every time, and the database only if it is missing.
  as_postgres "psql -v ON_ERROR_STOP=1 -qc \"alter user postgres password 'postgres'\""
  if ! as_postgres "psql -tAc \"select 1 from pg_database where datname = 'tde_suite'\"" | grep -q 1; then
    as_postgres "createdb tde_suite"
  fi
}

wait_for_database() {
  local url="${DATABASE_URL:-$(database_url)}"
  for _ in $(seq 1 60); do
    if node -e 'const { Client } = require("pg"); const c = new Client({ connectionString: process.argv[1] }); c.connect().then(() => c.end()).then(() => process.exit(0), () => process.exit(1));' "$url" 2>/dev/null; then
      return 0
    fi
    sleep 2
  done
  echo "The database did not answer at $url." >&2
  return 1
}

has_users() {
  local url="${DATABASE_URL:-$(database_url)}"
  node -e 'const { Client } = require("pg"); const c = new Client({ connectionString: process.argv[1] }); c.connect().then(() => c.query("select 1 from users limit 1")).then((r) => c.end().then(() => process.exit(r.rowCount ? 0 : 1)), () => process.exit(1));' "$url" 2>/dev/null
}

# npm ci only when the lock file has changed since the last install here.
install_packages() {
  local now
  now="$(sha256sum package-lock.json | cut -d' ' -f1)"
  if [ -d node_modules ] && [ -f "$RUN_DIR/installed" ] && [ "$(cat "$RUN_DIR/installed")" = "$now" ]; then return 0; fi
  npm ci
  echo "$now" > "$RUN_DIR/installed"
}

build() {
  npm run build
  git rev-parse HEAD > "$RUN_DIR/built" 2>/dev/null || date > "$RUN_DIR/built"
}

needs_build() {
  [ ! -f .next/BUILD_ID ] || [ ! -f "$RUN_DIR/built" ] || [ "$(cat "$RUN_DIR/built")" != "$(git rev-parse HEAD 2>/dev/null || echo none)" ]
}

stop() {
  local name group
  for name in app worker; do
    [ -f "$RUN_DIR/$name.pid" ] || continue
    # Each was started in its own process group, so this stops npm and what it started.
    group="$(cat "$RUN_DIR/$name.pid")"
    kill -- "-$group" 2>/dev/null || true
    # The worker finishes the pass it is on before it leaves.
    for _ in $(seq 1 20); do
      kill -0 -- "-$group" 2>/dev/null || break
      sleep 0.5
    done
    kill -KILL -- "-$group" 2>/dev/null || true
    rm -f "$RUN_DIR/$name.pid"
  done
}

running() { [ -f "$RUN_DIR/$1.pid" ] && kill -0 "$(cat "$RUN_DIR/$1.pid")" 2>/dev/null; }

answering() {
  node -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));' "http://localhost:${PORT}/api/health" 2>/dev/null
}

start() {
  if needs_build; then build; fi
  stop
  NODE_ENV=production setsid nohup npm start > "$RUN_DIR/app.log" 2>&1 < /dev/null &
  echo $! > "$RUN_DIR/app.pid"
  NODE_ENV=production setsid nohup npm run worker > "$RUN_DIR/worker.log" 2>&1 < /dev/null &
  echo $! > "$RUN_DIR/worker.pid"
  for _ in $(seq 1 60); do
    if answering; then return 0; fi
    sleep 1
  done
  echo "The app did not start. See $RUN_DIR/app.log." >&2
  return 1
}

status() {
  echo
  echo "The Digital Elites suite (preview)"
  echo "  Address:  $APP_URL"
  if running app && answering; then
    echo "  App:      running and answering"
  elif running app; then
    echo "  App:      starting, not answering yet  (see $RUN_DIR/app.log)"
  else
    echo "  App:      not running  (bash .devcontainer/preview.sh start)"
  fi
  if running worker; then echo "  Worker:   running"; else echo "  Worker:   not running"; fi
  echo
  echo "  Sign in with any of these. The password for all of them is: $DEMO_PASSWORD"
  echo "    owner@example.com    Owner"
  echo "    priya@example.com    Admin"
  echo "    tomas@example.com    Sales rep"
  echo "    aisha@example.com    Delivery member"
  echo "    client@example.com   Client (the portal)"
  if [ "$TWO_FACTOR_REQUIRED" = false ]; then
    echo "  Two-factor sign-in is switched off in this preview, so every account goes straight in."
  else
    echo "  The owner and the admin are asked to set up two-factor sign-in first; the others go straight in."
  fi
  echo
  echo "  Emails are written to .mail/ and logs to $RUN_DIR/. Nightly backups are off."
  echo "  This copy is for looking around, not real data."
  echo
  echo "  A 502 page at the address means the app was not up yet: wait for \"running and answering\""
  echo "  above, then reload. Still 502? Open the PORTS tab and click the globe next to port ${PORT}."
  echo
}

case "${1:-status}" in
  setup)
    install_packages
    ensure_database
    wait_for_database
    npm run db:migrate
    if has_users; then
      echo "The database already has people in it, so the demo data was left out."
      echo "Their passwords are whatever they were set to, not the one this script shows."
    else
      SEED_PASSWORD="$DEMO_PASSWORD" npm run db:seed
    fi
    build
    ;;
  start)
    ensure_database
    wait_for_database
    start
    status
    ;;
  stop)
    stop
    ;;
  update)
    install_packages
    ensure_database
    wait_for_database
    npm run db:migrate
    build
    start
    status
    ;;
  public | private)
    if [ -z "${CODESPACE_NAME:-}" ]; then
      echo "This only applies inside a GitHub codespace." >&2
      exit 2
    fi
    if gh codespace ports visibility "${PORT}:$1" -c "$CODESPACE_NAME"; then
      if [ "$1" = public ]; then
        echo
        echo "Public: anyone with this address can open the sign-in page, no GitHub account needed."
        echo "  $APP_URL"
        echo "They still need a sign-in. The demo password is: $DEMO_PASSWORD"
        echo "The address stops working when the codespace stops (after about 30 idle minutes)"
        echo "and works again when you reopen the codespace. Switch back with:"
        echo "  bash .devcontainer/preview.sh private"
      else
        echo "Private again: only you, signed in to GitHub, can open the address."
      fi
    else
      echo "GitHub refused the change. Do it by hand: PORTS tab, right-click port ${PORT}," >&2
      echo "Port Visibility, ${1^}. If Public is missing, the organization's settings do not allow it." >&2
      exit 1
    fi
    ;;
  status)
    # Opening the codespace also wakes the app if it is not running.
    if [ -f .next/BUILD_ID ] && ! running app; then ensure_database && wait_for_database && start || true; fi
    status
    ;;
  *)
    echo "Usage: preview.sh setup | start | stop | update | status | public | private" >&2
    exit 2
    ;;
esac
