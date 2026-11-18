#!/usr/bin/env bash
# Test Sluicify the way it is used for real: behind a Cloudflare quick tunnel, on a public
# https://<words>.trycloudflare.com address instead of localhost.
#
#   bash scripts/test-tunnel.sh          # build, start, print the address to open
#   bash scripts/test-tunnel.sh --fresh  # also restart the tunnel (a new address)
#
# The address stays the same until the tunnel container restarts. PUBLIC_URL is set to it so
# share links point at the tunnel; Google/GitHub sign-in cannot work on a random address (the
# provider needs a registered redirect URL), so test sign-in on a real domain.
set -euo pipefail
cd "$(dirname "$0")/.."

[ "${1:-}" = "--fresh" ] && docker compose --profile quick rm -sf quick-tunnel >/dev/null 2>&1 || true

# Start the tunnel before the app gets its final address (the app only needs a valid PUBLIC_URL to boot).
PUBLIC_URL="${PUBLIC_URL_BOOT:-http://localhost:3000}" docker compose --profile quick up -d --build app quick-tunnel

url=""
for _ in $(seq 1 45); do
  url=$(docker compose logs quick-tunnel 2>&1 | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -1 || true)
  [ -n "$url" ] && break
  sleep 2
done
[ -n "$url" ] || { echo "No tunnel address yet. Look at: docker compose logs quick-tunnel" >&2; exit 1; }

# Recreate the app with the tunnel address (the app believes client IPs only from the tunnel's fixed address, see docker-compose.yml).
PUBLIC_URL="$url" docker compose --profile quick up -d app

for _ in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q app)")" = healthy ] && break
  sleep 2
done

echo
echo "Test here: $url"
