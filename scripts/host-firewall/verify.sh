#!/usr/bin/env bash
# Verifies the loaded Sluicify host firewall with connection counters. Run on the Linux Docker host AFTER
# `apply.sh apply` and BEFORE `apply.sh confirm`. Needs root, nft, docker, python3.
#
# NOTHING HERE HAS BEEN RUN. Each check does two things: the connection attempt gives the expected result, AND the
# named rule's packet counter went up by the attempts (so the rule you think fired is the rule that fired). The
# "never contacted" claim for the private destination is measured at the destination, not assumed: a throwaway
# server on a separate temporary network logs every connection it gets, and must log none.
#
# Probe containers are throwaway (`docker run --rm`) and use node:24-slim (already on the host: it is the gateway's
# base image). The only things this creates are one temporary network and one temporary container, both removed
# on exit. It sends no traffic to anything except example.com, 1.1.1.1 and addresses that must be refused.
#
#   PROJECT=sluicify   Compose project name (networks are ${PROJECT}_front, _scan, _outbound)
#   APP_PORT=3000      the app's published loopback port, for the final "site still works" check
set -uo pipefail

PROJECT="${PROJECT:-sluicify}"
APP_PORT="${APP_PORT:-3000}"
TABLE=(inet sluicify_fw)
FRONT="${PROJECT}_front"; SCAN="${PROJECT}_scan"; OUTB="${PROJECT}_outbound"
TMPNET="${PROJECT}_fwtest"; VICTIM="${PROJECT}-fwtest-victim"
IMG=node:24-slim
pass=0; fail=0

[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 2; }
for c in nft docker python3; do command -v "$c" >/dev/null || { echo "$c is required" >&2; exit 2; }; done
nft list table "${TABLE[@]}" >/dev/null 2>&1 || { echo "the firewall table is not loaded: run apply.sh apply first" >&2; exit 2; }

ok() { pass=$((pass+1)); echo "PASS  $1"; }
no() { fail=$((fail+1)); echo "FAIL  $1${2:+  ($2)}"; }
cleanup() { docker rm -f "$VICTIM" >/dev/null 2>&1; docker network rm "$TMPNET" >/dev/null 2>&1; }
trap cleanup EXIT

counter() { # packets counted by the rule with this comment
  nft -j list table "${TABLE[@]}" | python3 -c '
import json, sys
name = sys.argv[1]
total = 0
for o in json.load(sys.stdin)["nftables"]:
    r = o.get("rule")
    if r and r.get("comment") == name:
        for e in r["expr"]:
            if "counter" in e:
                total += e["counter"]["packets"]
print(total)' "$1"
}

probe() { # network host port -> "connected" or "failed"
  docker run --rm --network "$1" "$IMG" node -e '
const s = require("net").connect({ host: process.argv[1], port: +process.argv[2], timeout: 4000 });
s.on("connect", () => { console.log("connected"); process.exit(0); });
s.on("timeout", () => { console.log("failed"); process.exit(0); });
s.on("error", () => { console.log("failed"); process.exit(0); });' "$2" "$3" 2>/dev/null | tail -1
}

expect_blocked() { # label network host port counter-name
  local before after got
  before=$(counter "$5"); got=$(probe "$2" "$3" "$4"); after=$(counter "$5")
  if [ "$got" != failed ]; then no "$1" "connection result: ${got:-none}"
  elif [ "$after" -le "$before" ]; then no "$1" "refused, but rule '$5' did not count it ($before -> $after)"
  else ok "$1 (rule $5: $before -> $after)"; fi
}
expect_allowed() { # label network host port counter-name
  local before after got
  before=$(counter "$5"); got=$(probe "$2" "$3" "$4"); after=$(counter "$5")
  if [ "$got" != connected ]; then no "$1" "connection result: ${got:-none}"
  elif [ "$after" -le "$before" ]; then no "$1" "connected, but rule '$5' did not count it ($before -> $after)"
  else ok "$1 (rule $5: $before -> $after)"; fi
}

echo "== The table only ever matches the Docker bridges (management access is untouched)"
refs=$(nft list table "${TABLE[@]}" | grep -oE '(iifname|oifname) ("[^"]+"|\{[^}]+\})' | grep -oE '"[^"]+"' | tr -d '"' | sort -u | tr '\n' ' ')
echo "      interfaces named in the rules: $refs"
case "$refs" in *eth*|*ens*|*enp*|*lo*|*wlan*|*docker0*) no "a rule names a non-Docker-bridge interface" "$refs";; *) ok "no rule matches the physical interface, loopback or docker0";; esac
nft list table "${TABLE[@]}" | grep -q 'policy accept' && ok "both hooks have policy accept: only explicit drops remove traffic" || no "chains are not policy accept"

echo; echo "== Setup: a throwaway server on its own temporary network (it logs every connection it receives)"
docker network create "$TMPNET" >/dev/null || { echo "could not create the temporary network" >&2; exit 2; }
docker run -d --name "$VICTIM" --network "$TMPNET" "$IMG" node -e 'require("net").createServer((s) => { console.log("CONNECTION"); s.end(); }).listen(80)' >/dev/null
sleep 2
VIP=$(docker inspect "$VICTIM" --format "{{(index .NetworkSettings.Networks \"$TMPNET\").IPAddress}}")
GW=$(docker network inspect "$OUTB" --format '{{(index .IPAM.Config 0).Gateway}}')
echo "      throwaway server $VIP:80; the outbound bridge's own (host) address $GW"
APPIP=$(docker ps --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=app" -q | head -1 | xargs -r docker inspect --format "{{(index .NetworkSettings.Networks \"$FRONT\").IPAddress}}")
echo "      the app's address on the front network: ${APPIP:-not running}"

echo; echo "== From the gateway's network (outbound): what must work"
expect_allowed "gateway reaches a public web server on 80 (example.com)" "$OUTB" example.com 80 out-web-accept
expect_allowed "gateway reaches a public web server on 443 (example.com)" "$OUTB" example.com 443 out-web-accept
if docker run --rm --network "$OUTB" "$IMG" node -e 'require("dns").lookup("example.com", (e) => process.exit(e ? 1 : 0))' >/dev/null 2>&1; then ok "gateway resolves names through the permitted resolver"; else no "gateway name resolution failed (is RESOLVERS right?)"; fi

echo; echo "== From the gateway's network (outbound): what must be refused (and counted)"
expect_blocked "a private host on another network (never contacted)" "$OUTB" "$VIP" 80 out-to-other-bridge-drop
n=$(docker logs "$VICTIM" 2>&1 | grep -c CONNECTION); [ "$n" = 0 ] && ok "the throwaway server logged 0 connections" || no "the throwaway server was contacted $n time(s)"
expect_blocked "a private address (10.255.255.1:80)" "$OUTB" 10.255.255.1 80 out-private-drop
expect_blocked "the cloud metadata address, HTTP (169.254.169.254:80)" "$OUTB" 169.254.169.254 80 out-private-drop
expect_blocked "the host itself (bridge address $GW:22)" "$OUTB" "$GW" 22 input-from-bridge-drop
expect_blocked "a public host on a non-web port (1.1.1.1:22)" "$OUTB" 1.1.1.1 22 out-other-drop
expect_blocked "a public host on port 53 that is not a permitted resolver (1.1.1.1:53)" "$OUTB" 1.1.1.1 53 out-other-drop
[ -n "$APPIP" ] && expect_blocked "the app on the other bridge ($APPIP:3000)" "$OUTB" "$APPIP" 3000 out-to-other-bridge-drop

echo; echo "== From the app/tunnel network (front)"
expect_allowed "reaches public HTTPS (example.com:443)" "$FRONT" example.com 443 front-tcp-accept
expect_blocked "a public host on port 80 is refused (example.com:80)" "$FRONT" example.com 80 front-other-drop
expect_blocked "a private address (10.255.255.1:80)" "$FRONT" 10.255.255.1 80 front-private-drop
expect_blocked "the cloud metadata address (169.254.169.254:80)" "$FRONT" 169.254.169.254 80 front-private-drop
expect_blocked "a throwaway server on another network" "$FRONT" "$VIP" 80 front-to-other-bridge-drop
n=$(docker logs "$VICTIM" 2>&1 | grep -c CONNECTION); [ "$n" = 0 ] && ok "the throwaway server still logged 0 connections" || no "the throwaway server was contacted $n time(s)"

echo; echo "== From the scanner's network (scan, internal): nothing routes out"
got=$(probe "$SCAN" 93.184.215.14 80); [ "$got" = failed ] && ok "a public address is unreachable from the scan network" || no "a public address was reachable from the scan network" "$got"
got=$(probe "$SCAN" "$VIP" 80); [ "$got" = failed ] && ok "the throwaway server is unreachable from the scan network" || no "throwaway server reachable from the scan network" "$got"

echo; echo "== The stack still works"
bad=$(docker ps --filter "label=com.docker.compose.project=$PROJECT" --format '{{.Names}} {{.Status}}' | grep -ci unhealthy)
[ "$bad" = 0 ] && ok "no container of the stack is unhealthy" || no "$bad container(s) unhealthy"
curl -fsS "http://127.0.0.1:$APP_PORT/health" >/dev/null && ok "the app answers on its published port" || no "the app does not answer on 127.0.0.1:$APP_PORT"
echo "      A real scan (and the tunnel) must still be tried by hand: sign in, scan example.com, open the public address."

echo; echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ] && echo "If this is all PASS and the real scan worked: apply.sh confirm. Otherwise do nothing: the table removes itself, or run apply.sh rollback."
exit "$fail"
