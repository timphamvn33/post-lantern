#!/usr/bin/env bash
# OWASP ZAP baseline (passive) scan of a local production copy with a throwaway database. Needs Docker.
# It never scans anyone else's site. Use: pnpm zap
set -euo pipefail
NAME=fbap-zap-db
URL=postgres://postgres:test-only@127.0.0.1:55432/fb_autopilot
OUT="$(pwd)/zap-report"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test-only -e POSTGRES_DB=fb_autopilot -p 127.0.0.1:55432:5432 postgres:17 >/dev/null
SERVER=
cleanup() {
  [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null || true
  docker rm -f -v "$NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT
for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done

# Blank values stop your own .env file from reaching a real service.
export DATABASE_URL="$URL" APP_URL=http://localhost:3100 DATA_DIR="$(mktemp -d)" META_FAKE=1 AI_FAKE=1 META_INBOX=1 \
  META_APP_ID= META_APP_SECRET=zap-secret META_CONFIG_ID= TOKEN_KEY= ANTHROPIC_API_KEY= RESEND_API_KEY= MAIL_FROM= \
  STRIPE_SECRET_KEY= STRIPE_WEBHOOK_SECRET= STRIPE_PRICE_STARTER= STRIPE_PRICE_PRO=
pnpm exec drizzle-kit migrate >/dev/null
TOKEN="$(pnpm exec tsx scripts/zap-seed.ts)"
pnpm exec next build >/dev/null
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3100 >/dev/null 2>&1 &
SERVER=$!
for _ in $(seq 1 60); do curl -sf http://localhost:3100/signin >/dev/null && break; sleep 1; done

mkdir -p "$OUT"
# The session cookie is added to every request so the signed-in pages are scanned too.
REPLACER="-config replacer.full_list(0).description=auth -config replacer.full_list(0).enabled=true \
-config replacer.full_list(0).matchtype=REQ_HEADER -config replacer.full_list(0).matchstr=Cookie \
-config replacer.full_list(0).regex=false -config replacer.full_list(0).replacement=__Host-session=$TOKEN"
MSYS_NO_PATHCONV=1 docker run --rm -v "$(cygpath -w "$OUT" 2>/dev/null || echo "$OUT"):/zap/wrk:rw" \
  ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://host.docker.internal:3100/posts -r report.html -w report.md -z "$REPLACER" -I
