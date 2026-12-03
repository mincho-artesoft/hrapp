#!/bin/sh
set -eu
cd "$(dirname "$0")"
test -r /etc/cloud-calendars-api/production.json
test -f dist/standalone.js
test -f node_modules/reflect-metadata/Reflect.js
docker run --name "cloud-calendars-api-${1:?release required}" -d \
  --restart unless-stopped --user node --read-only --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m --log-opt max-size=10m --log-opt max-file=3 \
  -p "127.0.0.1:${2:-9471}:9471" --env BOOKING_WORKER="${3:-enabled}" \
  -v "$PWD:/app:ro" -v /etc/cloud-calendars-api/production.json:/run/cloud-calendars.json:ro \
  -w /app node:22-alpine node hetzner-entry.cjs
