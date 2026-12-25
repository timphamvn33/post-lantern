#!/usr/bin/env bash
# Browser tests against a fresh throwaway database. Needs Docker. Use: pnpm e2e, or E2E_PROD=1 pnpm e2e
set -euo pipefail
NAME=fbap-test-db
URL=postgres://postgres:test-only@127.0.0.1:55432/fb_autopilot
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test-only -e POSTGRES_DB=fb_autopilot -p 127.0.0.1:55432:5432 postgres:17 >/dev/null
trap 'docker rm -f -v "$NAME" >/dev/null' EXIT
# The first start restarts the server once, so wait for the port to answer twice.
for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
DATABASE_URL="$URL" pnpm exec drizzle-kit migrate >/dev/null
E2E_DATABASE_URL="$URL" pnpm exec playwright test --reporter=line "$@"
