#!/usr/bin/env bash
# Checks the scanner isolation on the REAL container and network configuration (not mocks).
#
#   bash scripts/verify-isolation.sh            # builds and runs a disposable stack, then removes it
#
# Needs Docker with Compose, and internet access (the positive controls scan real public pages).
# It uses its own Compose project ("sluicifyverify"), its own volumes and port 3199, a throwaway
# env file with FAKE secrets, and never touches another stack or its volumes. Nothing here is a real
# credential. Each line printed is PASS or FAIL; the exit code is the number of failures.
#
# What it can and cannot show: it exercises whatever host this runs on. It says nothing about a
# different host (an Oracle VM's kernel, AppArmor and firewall can differ): repeat it there.
set -uo pipefail
cd "$(dirname "$0")/.."

PROJ=sluicifyverify
PORT=3199
TMP="$(mktemp -d)"
ENVF="$TMP/verify.env"
OVERRIDE="scripts/isolation/compose.verify.yml"
FAKE1="FAKE-SECRET-app-only-7f3a91c2"
FAKE2="FAKE-SECRET-scanner-env-c41d08aa"
FAKE3="FAKE-TOKEN-scanner-env-9be2d7e5"
TUNNEL_IP=172.29.98.10 # the address the app trusts in this disposable stack (a stand-in tunnel sits here)
cat > "$ENVF" <<EOF
TRUSTED_PROXIES=172.29.98.10,172.29.98.11
FRONT_SUBNET=172.29.98.0/24
FRONT_BRIDGE=sluicv-front
SCAN_BRIDGE=sluicv-scan
OUT_BRIDGE=sluicv-out
FRONT_RANGE=172.29.98.128/25
TUNNEL_IP=$TUNNEL_IP
QUICK_TUNNEL_IP=172.29.98.11
PUBLIC_URL=http://localhost:$PORT
APP_PORT=$PORT
GOOGLE_CLIENT_ID=fake-client-id
GOOGLE_CLIENT_SECRET=$FAKE1
GITHUB_CLIENT_SECRET=$FAKE1
DAILY_SCAN_LIMIT=500
EOF
export FAKE2 FAKE3
DC=(docker compose -p "$PROJ" --env-file "$ENVF" -f docker-compose.yml -f "$OVERRIDE")

pass=0; fail=0
ok() { pass=$((pass+1)); echo "PASS  $1"; }
no() { fail=$((fail+1)); echo "FAIL  $1${2:+  ($2)}"; }
check() { if [ "$2" = "0" ]; then ok "$1"; else no "$1" "${3:-}"; fi; }
section() { echo; echo "== $1"; }
jsonl() { # print probe lines as PASS/FAIL and count them
  local label="$1" line
  while IFS= read -r line; do
    case "$line" in
      *'"summary":true'*) ;;
      *'"residual":true'*) echo "RESID $(node -e 'const r=JSON.parse(process.argv[1]);console.log(r.name+"  ->  "+r.got)' "$line")" ;;
      *'"skipped":true'*) echo "SKIP  $(node -e 'console.log(JSON.parse(process.argv[1]).name)' "$line")" ;;
      *'"ok":true'*) pass=$((pass+1)); echo "PASS  $(node -e 'console.log(JSON.parse(process.argv[1]).name)' "$line")" ;;
      *'"ok":false'*) fail=$((fail+1)); echo "FAIL  $(node -e 'const r=JSON.parse(process.argv[1]);console.log(r.name+"  (expected "+r.expect+", got "+r.got+")")' "$line")" ;;
      *) echo "      $label: $line" ;;
    esac
  done
}
cleanup() { docker rm -f p1-failclosed-a p1-failclosed-b p1-victim >/dev/null 2>&1; "${DC[@]}" down -v --remove-orphans >/dev/null 2>&1; rm -rf "$TMP"; }
trap cleanup EXIT

section "Build and start (project $PROJ, fake secrets, scanner env deliberately polluted with fake secrets)"
"${DC[@]}" build >/dev/null 2>&1; check "images build" $?
"${DC[@]}" up -d >/dev/null 2>&1; check "stack starts" $?
for i in $(seq 1 60); do
  s=$("${DC[@]}" ps --format '{{.Service}}={{.Health}}' | tr '\n' ' ')
  case "$s" in *app=healthy*scanner=healthy*|*scanner=healthy*app=healthy*) break;; esac
  sleep 2
done
echo "      health: $s"
APP=$("${DC[@]}" ps -q app); SCN=$("${DC[@]}" ps -q scanner); EGR=$("${DC[@]}" ps -q egress)
case "$s" in *scanner=healthy*) ok "scanner passed its own isolation self-test (healthy)";; *) no "scanner healthy" "$s"; "${DC[@]}" logs scanner | tail -5;; esac

section "Deployed configuration (docker inspect)"
jsonl inspect < <(docker inspect "$APP" "$SCN" "$EGR" | node scripts/isolation/inspect-check.mjs "$PROJ")
NETINT=$(docker network inspect "${PROJ}_scan" --format '{{.Internal}}')
[ "$NETINT" = "true" ]; check "the scan network is internal (no gateway, no route out)" $?
docker exec "$APP" sh -c 'ls /ms-playwright >/dev/null 2>&1 || command -v chromium chrome chrome-headless-shell >/dev/null 2>&1' 2>/dev/null; [ $? -ne 0 ]; check "the app image contains no browser" $?
APPIP=$(docker inspect "$APP" --format "{{(index .NetworkSettings.Networks \"${PROJ}_front\").IPAddress}}")
echo "      app container address: $APPIP"
# MSYS_NO_PATHCONV: Git Bash on Windows would otherwise rewrite /sys/... into a Windows path.
cg() { MSYS_NO_PATHCONV=1 docker exec "$SCN" cat "$1" 2>/dev/null; }
mm=$(cg /sys/fs/cgroup/memory.max); pm=$(cg /sys/fs/cgroup/pids.max); cm=$(cg /sys/fs/cgroup/cpu.max)
echo "      scanner cgroup memory.max=$mm pids.max=$pm cpu.max=$cm"
[ -n "$mm" ] && [ "$mm" != "max" ]; check "scanner memory ceiling enforced by the kernel" $?
[ -n "$pm" ] && [ "$pm" != "max" ]; check "scanner process ceiling enforced by the kernel" $?
[ -n "$cm" ] && case "$cm" in max*) false;; *) true;; esac; check "scanner CPU ceiling enforced by the kernel" $?

fs=$(MSYS_NO_PATHCONV=1 docker exec "$SCN" sh -c 'df -k /run/scanner | tail -1' 2>/dev/null)
echo "      scanner /run/scanner: $fs"
case "$fs" in tmpfs*) ok "the shared control volume is memory-backed (tmpfs)";; *) no "shared volume is tmpfs" "$fs";; esac
size=$(echo "$fs" | awk '{print $2}'); [ -n "$size" ] && [ "$size" -le 1024 ]; check "and capped at 1 MB, so the scanner cannot fill a disk through it" $?

section "Concurrency in force (compose resolves the effective value)"
cfg=$("${DC[@]}" config | grep -E 'MAX_CONCURRENT_SCANS' | tr -d ' ' | sort -u | tr '\n' ' ')
echo "      $cfg"
[ "$cfg" = 'MAX_CONCURRENT_SCANS:"1" ' ]; check "app and scanner both resolve MAX_CONCURRENT_SCANS to 1 (no override undoes it)" $?

qcfg=$("${DC[@]}" config | grep -E 'MAX_QUEUE_(LENGTH|WAIT_MS)' | tr -d ' ' | sort -u | tr '\n' ' ')
echo "      $qcfg"
[ "$qcfg" = 'MAX_QUEUE_LENGTH:"3" MAX_QUEUE_WAIT_MS:"30000" ' ]; check "the queue resolves to 3 waiting scans and a 30 s wait (separate from the one running scan)" $?

section "Environment isolation: fake secrets in the scanner's own env must not reach any Chromium process"
curl -s -m 90 -X POST "localhost:$PORT/api/scan" -H 'content-type: application/json' -H "origin: http://localhost:$PORT" -d '{"url":"https://example.com"}' -o "$TMP/scan.json" &
SCANPID=$!
sleep 3.5   # the browser is up (the scanner waits several seconds on the page)
SWEEP=$(docker exec -i "$SCN" node - "$FAKE1" "$FAKE2" "$FAKE3" < scripts/isolation/proc-sweep.mjs)
wait $SCANPID
echo "$SWEEP" > "$TMP/sweep.json"
node -e '
const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const out = (ok, name, d = "") => console.log((ok ? "PASS  " : "FAIL  ") + name + (ok || !d ? "" : "  (" + d + ")"));
const chrom = s.chromium, rend = chrom.filter((p) => p.type === "renderer");
out(s.holders.some((h) => /node/.test(h.prog) && h.held.length >= 2), "positive control: the sweep sees the fake secrets in the scanner (node) process", JSON.stringify(s.holders.map((h) => h.prog)));
out(chrom.length >= 4, "a live scan has Chromium processes to inspect (" + chrom.length + ")");
out(chrom.every((p) => p.held.length === 0), "no Chromium process holds any fake secret (env or command line)", JSON.stringify(chrom.filter((p) => p.held.length)));
out(rend.length >= 1 && rend.every((p) => p.seccomp === 2), "every renderer runs under a seccomp filter (Seccomp: 2)", JSON.stringify(rend.map((p) => p.seccomp)));
out(chrom.every((p) => !p.noSandboxFlag), "no Chromium process was started with --no-sandbox");
out(chrom.every((p) => p.uid !== 0 && p.uid > 0), "no Chromium process runs as root (uid " + [...new Set(chrom.map((p) => p.uid))] + ")");
out(chrom.every((p) => p.noNewPrivs === 1), "every Chromium process has no_new_privs set");
out(chrom.filter((p) => p.ownUserNs).length >= 1 && chrom.filter((p) => p.ownUserNs).every((p) => /^0+$/.test(p.capEff)), "every Chromium process in the container user namespace has an empty effective capability set", JSON.stringify(chrom.filter((p) => p.ownUserNs).map((p) => [p.type, p.capEff])));
const inner = chrom.filter((p) => !p.ownUserNs);
console.log("INFO  " + inner.length + " sandbox helper(s) live in a child user namespace (" + [...new Set(inner.map((p) => p.type + ":" + p.capEff))] + "): capabilities there apply only inside that namespace, not to the container or host");
' "$TMP/sweep.json" > "$TMP/sweep.out"
while IFS= read -r l; do case "$l" in PASS*) pass=$((pass+1));; FAIL*) fail=$((fail+1));; esac; echo "$l"; done < "$TMP/sweep.out"
node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.exit(s.report&&s.report.grade&&s.total>0&&String(s.screenshot).startsWith("data:image/jpeg")?0:1)' "$TMP/scan.json"; check "the scan that ran during the sweep returned a real report (grade, requests, screenshot)" $?
n=$(docker exec "$SCN" env | grep -c "FAKE-SECRET-app-only"); [ "$n" = 0 ]; check "the app-only fake secret (set for the app) is not in the scanner container's environment at all" $?
cfgenv=$(docker compose -p "$PROJ" --env-file "$ENVF" -f docker-compose.yml config --format json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(Object.keys(JSON.parse(s).services.scanner.environment).sort().join(",")))')
echo "      scanner environment as defined in docker-compose.yml: $cfgenv"
[ "$cfgenv" = "EGRESS_PROXY,MAX_CONCURRENT_SCANS,PUBLIC_URL,SCAN_TIMEOUT_MS" ]; check "docker-compose.yml gives the scanner only non-secret settings" $?

section "Fail closed: without Playwright's seccomp profile, or without no-new-privileges, the scanner refuses to scan"
IMG="${PROJ}-scanner"
docker run -d --name p1-failclosed-a --network "${PROJ}_scan" -e EGRESS_PROXY=http://egress:3128 --cap-drop ALL --cap-add SYS_CHROOT --security-opt no-new-privileges --shm-size 256m "$IMG" >/dev/null
docker run -d --name p1-failclosed-b --network "${PROJ}_scan" -e EGRESS_PROXY=http://egress:3128 --cap-drop ALL --cap-add SYS_CHROOT --security-opt seccomp=docker/seccomp-scanner.json --shm-size 256m "$IMG" >/dev/null
sleep 40
for c in a b; do
  r=$(docker logs "p1-failclosed-$c" 2>&1 | grep scanner_selftest | tail -1)
  docker exec "p1-failclosed-$c" node src/scanner/healthcheck.js; rc=$?
  case "$r" in *'"ready":false'*) ok "variant $c: self-test reports not ready";; *) no "variant $c self-test" "$r";; esac
  [ $rc -ne 0 ]; check "variant $c: healthcheck fails, so no scans are taken" $?
  echo "      reason: $(echo "$r" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).reason.slice(0,140))}catch{console.log(s.slice(0,140))}})')"
done
docker rm -f p1-failclosed-a p1-failclosed-b p1-victim >/dev/null 2>&1

section "Network enforcement from inside the scanner (what a compromised browser could try)"
# A stand-in for "any private host": a disposable server on the gateway's own OUTBOUND network.
OUTNET="${PROJ}_outbound"
docker run -d --name p1-victim --network "$OUTNET" node:24-slim node -e 'require("http").createServer((q,r)=>r.end("PRIVATE-VICTIM")).listen(80)' >/dev/null
sleep 2
VICTIM=$(docker inspect p1-victim --format "{{(index .NetworkSettings.Networks \"$OUTNET\").IPAddress}}")
SCNIP=$(docker inspect "$SCN" --format "{{(index .NetworkSettings.Networks \"${PROJ}_scan\").IPAddress}}")
echo "      stand-in private host on the outbound network: $VICTIM; scanner address: $SCNIP"
jsonl net < <(docker exec -i "$SCN" node --input-type=module - "$APPIP" "$VICTIM" < scripts/isolation/net-probe.mjs)

section "Compromised GATEWAY (separately from a compromised scanner): what it holds and what Docker still stops, then the limits, shown not hidden"
jsonl gateway < <(docker exec -i "$EGR" node --input-type=module - "$APPIP" "$VICTIM" "$SCNIP" "$FAKE1" "$FAKE2" "$FAKE3" < scripts/isolation/gateway-probe.mjs)
section "Real Chromium against hostile and public destinations, and with the proxy bypassed"
jsonl chromium < <(docker exec -i "$SCN" node --input-type=module - < scripts/isolation/chromium-probe.mjs)

section "Control channel (run from the app container, playing the app with a key of its own: the app's real private key lives only in the app's memory)"
docker exec -i "$APP" node --input-type=module - prepare < scripts/isolation/handoff-probe.mjs > "$TMP/handoff1"
jsonl handoff < "$TMP/handoff1"
STATE=$(grep '^{"state"' "$TMP/handoff1")
[ -n "$STATE" ]; check "the probe produced tickets to carry across a scanner restart" $?
section "Scanner restart: tickets from before it must all be refused (docker restart of the scanner container)"
docker restart "$SCN" >/dev/null; check "scanner container restarts" $?
for i in $(seq 1 60); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$SCN")" = healthy ] && break
  sleep 2
done
[ "$(docker inspect -f '{{.State.Health.Status}}' "$SCN")" = healthy ]; check "scanner passes its isolation self-test again after the restart" $?
docker exec -i -e "STATE=$STATE" "$APP" node --input-type=module - after < scripts/isolation/handoff-probe.mjs > "$TMP/handoff2"
jsonl handoff-after < "$TMP/handoff2"

section "Client-IP attribution: only the tunnel's fixed address is believed (disposable stand-in tunnel; never the real tunnel)"
STANDIN=$("${DC[@]}" ps -q tunnel-standin)
logs_ips() { docker logs "$APP" 2>&1 | grep '"event":"sign_in_failed"' | tail -n "$1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(s.trim().split("\n").map(l=>JSON.parse(l).ip.replace(/^::ffff:/,"")).join(",")))'; }
# positive control: the stand-in tunnel (the trusted address) is believed, and a non-address falls back to its own address
jsonl identity-trusted < <(docker exec -i "$STANDIN" node --input-type=module - "app:3000" trusted < scripts/isolation/identity-probe.mjs)
[ "$(logs_ips 5)" = "203.0.113.50,203.0.113.51,$TUNNEL_IP,2001:db8::77,203.0.113.50" ]; check "app attributes forwarded visitors from the trusted tunnel address correctly (and a non-address to the tunnel itself)" $?
# negative control 1: the gateway, a different container whose route to the app is Docker forwarding between bridges
jsonl identity-gateway < <(docker exec -i "$EGR" node --input-type=module - "$APPIP:3000" untrusted < scripts/isolation/identity-probe.mjs)
ips=$(logs_ips 5)
case "$ips" in *203.0.113.*|*198.51.100.*|*2001:db8*|*garbage*|*"$TUNNEL_IP"*) no "the gateway's forged X-Forwarded-For was believed" "$ips";; *) [ "$(echo "$ips" | tr ',' '\n' | sort -u | wc -l)" = 1 ] && ok "the gateway cannot choose its IP: all five forged requests were attributed to its one real address ($ips)" || no "gateway requests attributed inconsistently" "$ips";; esac
# negative control 2: a direct caller on the host's published loopback port
for v in "203.0.113.50" "198.51.100.7, 203.0.113.51" "garbage" "2001:db8::77" "203.0.113.50"; do
  curl -s -o /dev/null -H "x-forwarded-for: $v" "localhost:$PORT/auth/google/callback?state=probe"
done
ips=$(logs_ips 5)
case "$ips" in *203.0.113.*|*198.51.100.*|*2001:db8*|*garbage*|*"$TUNNEL_IP"*) no "a direct caller's forged X-Forwarded-For was believed" "$ips";; *) [ "$(echo "$ips" | tr ',' '\n' | sort -u | wc -l)" = 1 ] && ok "a direct caller on the published port cannot choose its IP ($ips)" || no "direct caller attributed inconsistently" "$ips";; esac
# the same forged requests, aimed at the gateway-to-app path, must also count against ONE bucket (the probe checked the counts)

section "Backup and restore on the real container volume (synthetic rows, disposable volume)"
jsonl backup < <(docker exec -i "$APP" node --input-type=module - < scripts/isolation/backup-probe.mjs)

for c in "$SCN" "$EGR"; do docker exec "$c" sh -c 'test -e /ledger' 2>/dev/null; [ $? -ne 0 ]; check "the decision ledger is not mounted in the $( [ "$c" = "$SCN" ] && echo scanner || echo gateway ) container" $?; done
curl -s "localhost:$PORT/health" | grep -q '"locked"'; [ $? -ne 0 ]; check "the app is not locked: its database is in step with its ledger" $?

section "App-side limits through the real stack"
code=$(curl -s -o "$TMP/o" -w '%{http_code}' -X POST "localhost:$PORT/api/scan" -H 'content-type: application/json' -H "origin: http://localhost:$PORT" -d '{"url":"http://127.0.0.1"}'); [ "$code" = 400 ]; check "private address refused by the app (400)" $?
code=$(curl -s -o "$TMP/o" -w '%{http_code}' -X POST "localhost:$PORT/api/scan" -H 'content-type: application/json' -H "origin: http://localhost:$PORT" -d '{"url":"https://example.com:8443/"}'); [ "$code" = 400 ] && grep -q "80 and 443" "$TMP/o"; check "non-web port refused by the app with a plain message (400)" $?

section "Cancellation, cleanup and concurrency"
count() { docker exec -i "$SCN" node - < scripts/isolation/proc-sweep.mjs | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).chromium.filter(p=>p.type==="browser").length))'; }
curl -s -m 2 -X POST "localhost:$PORT/api/scan" -H 'content-type: application/json' -H "origin: http://localhost:$PORT" -d '{"url":"https://example.org"}' >/dev/null 2>&1   # visitor leaves after 2s
n=1; for i in $(seq 1 20); do n=$(count); [ "$n" = 0 ] && break; sleep 1; done
[ "$n" = 0 ]; check "a visitor who leaves mid-scan leaves no Chromium process behind (checked every second for up to 20s)" $? "still $n browser processes"
code=$(curl -s -m 60 -o "$TMP/o" -w '%{http_code}' -X POST "localhost:$PORT/api/scan" -H 'content-type: application/json' -H "origin: http://localhost:$PORT" -d '{"url":"https://example.com"}'); [ "$code" = 200 ]; check "the next scan still succeeds after a cancelled one (slot released)" $?
peak=0
for u in https://example.com https://example.org https://www.iana.org; do
  curl -s -m 120 -o /dev/null -X POST "localhost:$PORT/api/scan" -H 'content-type: application/json' -H "origin: http://localhost:$PORT" -d "{\"url\":\"$u\"}" &
done
for i in $(seq 1 70); do n=$(count); [ "$n" -gt "$peak" ] && peak=$n; sleep 0.5; [ "$(jobs -r | wc -l)" = 0 ] && break; done
wait
echo "      peak simultaneous browsers with 3 scans requested at once: $peak"
[ "$peak" -le 1 ] && [ "$peak" -ge 1 ]; check "with MAX_CONCURRENT_SCANS=1, three simultaneous scans never run more than one browser at a time" $?
n=$(count); [ "$n" = 0 ]; check "no Chromium process remains once all scans are done" $?

section "Safe rollback: SCANNING_ENABLED=0 refuses scans, everything else keeps working"
SCANNING_ENABLED=0 "${DC[@]}" up -d app >/dev/null 2>&1
for i in $(seq 1 30); do curl -sf "localhost:$PORT/health" >/dev/null && break; sleep 1; done
code=$(curl -s -o "$TMP/o" -w '%{http_code}' -X POST "localhost:$PORT/api/scan" -H 'content-type: application/json' -H "origin: http://localhost:$PORT" -d '{"url":"https://example.com"}'); [ "$code" = 503 ]; check "with the switch off a scan answers 503" $?
code=$(curl -s -o /dev/null -w '%{http_code}' "localhost:$PORT/"); [ "$code" = 200 ]; check "the site itself still loads" $?
code=$(curl -s -o /dev/null -w '%{http_code}' "localhost:$PORT/api/me"); [ "$code" = 200 ]; check "accounts and the API still answer" $?
docker exec "$APP" sh -c 'command -v chromium chrome >/dev/null' 2>/dev/null; [ $? -ne 0 ]; check "there is still no browser inside the app container" $?

echo
echo "RESULT: $pass passed, $fail failed"
exit $fail
