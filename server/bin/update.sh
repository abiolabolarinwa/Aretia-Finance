#!/usr/bin/env bash
# Pull the latest kit, rebuild, apply any new migration, restart PostgREST so it sees new tables, and recreate Caddy so it
# reads the new Caddyfile: it reads its list of allowed tables only at start, and the single-file mount keeps the old file
# after a pull replaces it, so without this a new table answers 404 through Caddy.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
git -C "$HERE/.." pull --ff-only
# The indexer worker and the live stream sit in the "worker" profile: built and started with everything else, or new
# indexer code (a new task, a fix) would never reach the running worker.
"${DC[@]}" --profile worker build
"${DC[@]}" run --rm migrate
"${DC[@]}" --profile worker up -d
"${DC[@]}" restart postgrest
"${DC[@]}" up -d --force-recreate caddy
"${DC[@]}" ps
