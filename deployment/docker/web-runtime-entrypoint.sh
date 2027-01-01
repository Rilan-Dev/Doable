#!/bin/sh
# Web container runtime entrypoint — rewrites NEXT_PUBLIC_* placeholders
# baked into the Next.js client bundle at build time with the operator's
# real URLs from container env.
#
# Why: Next.js inlines NEXT_PUBLIC_* into the client JS at build time, so a
# pre-built distributable image would normally be locked to whatever URL it
# was built with. Building with placeholder strings (__ORBIN_API_URL__,
# __ORBIN_WS_URL__, __ORBIN_APP_URL__) and sed-replacing them here at
# startup lets one image work for any deployment.
#
# Local source builds pass real URLs as docker-compose build args, so the
# placeholders never make it into the bundle — sed below finds no matches
# and the operation is effectively a no-op (~50-100ms file scan).
set -e
# Stamp this container boot; /api/version serves it and the client reloads
# the tab when it changes (components/build-watcher).
export ORBIN_BOOT_TS="$(date +%s)"

API_URL="${NEXT_PUBLIC_API_URL:-http://localhost:4000}"
WS_URL="${NEXT_PUBLIC_WS_URL:-ws://localhost:4001}"
APP_URL="${NEXT_PUBLIC_APP_URL:-http://localhost:3000}"
PUBLISH_DOMAIN="${NEXT_PUBLIC_PUBLISH_DOMAIN:-orbin.example}"

# Only touch JS/HTML/JSON in the standalone bundle + static assets — the
# only files where NEXT_PUBLIC_* values end up after `next build`.
# NOTE: the Dockerfile copies the CONTENTS of .next/standalone into /app, so
# at runtime the server bundle is /app/apps/web/.next/server — the historical
# ".next/standalone" entry below never matches and is skipped by the -d guard.
# Without .next/server the SSR chunks keep their build-time placeholders while
# the client chunks get real values, so server-rendered markup disagreed with
# the hydrated DOM. Kept standalone in the list for non-docker callers.
TARGET_DIRS="/app/apps/web/.next/standalone /app/apps/web/.next/server /app/apps/web/.next/static"

# Use find -exec instead of xargs to handle no-match gracefully; redirect
# 2>/dev/null to swallow "Permission denied" on files the node user can't
# read (shouldn't happen since build chowned everything, but cheap defense).
for d in $TARGET_DIRS; do
  [ -d "$d" ] || continue
  find "$d" -type f \( -name '*.js' -o -name '*.html' -o -name '*.json' -o -name '*.css' \) \
    -exec sed -i \
      -e "s|__ORBIN_API_URL__|${API_URL}|g" \
      -e "s|__ORBIN_WS_URL__|${WS_URL}|g" \
      -e "s|__ORBIN_APP_URL__|${APP_URL}|g" \
      -e "s|__ORBIN_PUBLISH_DOMAIN__|${PUBLISH_DOMAIN}|g" {} + 2>/dev/null || true
done

exec "$@"
