#!/usr/bin/env bash
# Runs the response-text capture checks that need a real, sandboxed Chromium inside the hardened scanner image:
#   1. all the capture, key ring, store and API tests on Linux (POSIX file modes and symlink checks that Windows skips)
#   2. server/e2e/bodycapture.e2e.js   the real browserScan against a .test fixture site, with and without a fixture list
#   3. server/e2e/bodies-view.e2e.js   hostile text opened in the sandboxed Chromium through the real app
#   4. server/e2e/response-viewer.e2e.js   the whole UI workflow (needs a web build: npm --prefix web run build)
#   5. server/e2e/bodycapture-real.e2e.js   REAL MODE (built, off everywhere): the real browserScan against fixture "public"
#      sites under RFC 2606 names on 127.0.0.1:80, with the scanner switched to real and without it
#   6. server/e2e/response-viewer-real.e2e.js   the real-mode viewer UI in the sandboxed Chromium (fake scanner)
#
# Disposable containers only: `--network none` (no route anywhere; the fixture site and the gateway code listen on loopback
# inside the container), the scanner's own hardening (read-only root, cap_drop ALL + SYS_CHROOT, seccomp profile,
# no-new-privileges), a memory limit and a timeout. The repo's server/src, server/test and server/e2e are mounted READ-ONLY
# over the image's copies, so the image's node_modules and Chromium are used with the current code. Nothing touches the
# running stack, any volume or network of it, the real data, or any secret.
#
#   bash scripts/isolation/run-capture-e2e.sh            (from the repository root; needs the sluicifyverify-scanner image)
set -uo pipefail
IMAGE="${IMAGE:-sluicifyverify-scanner:latest}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -W 2>/dev/null || pwd)"
NAME="sluic-cap-$$"
trap 'docker rm -f "$NAME-a" "$NAME-b" "$NAME-c" "$NAME-d" "$NAME-e" "$NAME-f" "$NAME-g" "$NAME-h" >/dev/null 2>&1' EXIT
fail=0

run() { # name, [--docker-option=value...] [ENV=value...] -- command...
  local name="$1"; shift
  local envs=() opts=()
  while [ "$1" != "--" ]; do case "$1" in --*) opts+=("$1");; *) envs+=(-e "$1");; esac; shift; done; shift
  MSYS_NO_PATHCONV=1 timeout 240 docker run --name "$NAME-$name" --init --network none --read-only --cap-drop ALL --cap-add SYS_CHROOT \
    --security-opt no-new-privileges:true --security-opt seccomp=./docker/seccomp-scanner.json \
    --tmpfs /tmp:size=512m,mode=1777 --shm-size 1g --memory 2g --memory-swap 2g --cpus 1.5 --pids-limit 512 \
    -v "$ROOT/server/src:/app/server/src:ro" -v "$ROOT/server/test:/app/server/test:ro" -v "$ROOT/server/e2e:/app/server/e2e:ro" -v "$ROOT/web/dist:/app/web/dist:ro" \
    "${opts[@]}" "${envs[@]}" --entrypoint node "$IMAGE" "$@" 2>&1
  local code=$?
  echo "exit=$code oomKilled=$(docker inspect -f '{{.State.OOMKilled}}' "$NAME-$name" 2>/dev/null)"
  docker rm -f "$NAME-$name" >/dev/null 2>&1
  return $code
}
summarize() { grep -E '"(ok|summary|info)"' | sed 's/^/  /' | cut -c1-220; }
# A section passes only when its file really ran what it is meant to: the container exited 0, no check failed, at least
# the expected number of checks passed, and (for the capture runs) the info line shows the setting the section is about.
# "failed":0 alone would pass a run that took the other branch (a missing variable) or ran nothing at all.
expect() { # output, minimum passing checks, [text the info line must contain]
  local out="$1" min="$2" want="${3:-}" n
  n=$(echo "$out" | grep -c '"ok":true')
  echo "$out" | grep -q '^exit=0 ' || { echo "  FAILED: the container did not exit 0"; return 1; }
  echo "$out" | grep -q '"failed":0' || { echo "  FAILED: a check failed, or the run never reached its summary"; return 1; }
  [ "$n" -ge "$min" ] || { echo "  FAILED: $n checks passed, at least $min expected"; return 1; }
  if [ -n "$want" ]; then echo "$out" | grep '"info":true' | grep -qF -- "$want" || { echo "  FAILED: the info line does not show $want"; return 1; }; fi
  echo "  $n checks passed (at least $min required)${want:+, $want}"
}

echo "== 1. unit tests on Linux (key ring modes, symlinks, store, boundary)"
out=$(run a -- --test "test/bodi*.test.js" "test/body*.test.js"); echo "$out" | grep -E "^ℹ (tests|pass|fail|skipped)|^✖|exit="
pass=$(echo "$out" | sed -n 's/^ℹ pass \([0-9]*\)$/\1/p')
# Linux runs every case (no Windows symlink skips), so nothing may be skipped, and an empty match must not pass.
{ echo "$out" | grep -q '^exit=0 ' && echo "$out" | grep -q "^ℹ fail 0$" && echo "$out" | grep -q "^ℹ skipped 0$" && [ "${pass:-0}" -ge 134 ] && echo "  $pass tests passed (at least 134 required), none skipped"; } || { echo "  FAILED: expected at least 134 passing tests, none failed or skipped"; fail=1; }

echo "== 2. real browserScan, fixture hosts configured on the scanner"
out=$(run b BODY_CAPTURE_FIXTURE_HOSTS=fx.test -- e2e/bodycapture.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="
expect "$out" 10 '"fixtureHosts":"fx.test"' || fail=1

echo "== 3. real browserScan, NO fixture list on the scanner (the production default)"
out=$(run c -- e2e/bodycapture.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="
expect "$out" 1 '"fixtureHosts":null' || fail=1

echo "== 4. hostile text in the sandboxed Chromium through the real app"
out=$(run d -- e2e/bodies-view.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="
expect "$out" 4 || fail=1

echo "== 5. the whole UI workflow in the sandboxed Chromium (opt-in, Response tab, masking, search, keyboard, phone, expiry)"
[ -f "$ROOT/web/dist/index.html" ] || { echo "no web build: run npm --prefix web run build first"; fail=1; }
out=$(run e -- e2e/response-viewer.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="
expect "$out" 20 || fail=1

# Real mode needs the fixture "public" sites on port 80. Only these two containers may bind a low port, and only inside
# their own network namespace (--network none): the sysctl changes nothing on the host and opens no route anywhere.
LOWPORT="--sysctl=net.ipv4.ip_unprivileged_port_start=80"
echo "== 6. REAL MODE: real browserScan against fixture public sites, the scanner switched to real"
out=$(run f "$LOWPORT" BODY_CAPTURE_SCANNER_MODE=real -- e2e/bodycapture-real.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="
expect "$out" 8 '"scannerMode":"real"' || fail=1

echo "== 7. REAL MODE: the same scan with the scanner NOT switched to real (the default) keeps nothing"
out=$(run g "$LOWPORT" -- e2e/bodycapture-real.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="
expect "$out" 1 '"scannerMode":"fixture"' || fail=1

echo "== 8. REAL MODE: the viewer UI in the sandboxed Chromium (fake scanner)"
out=$(run h -- e2e/response-viewer-real.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="
expect "$out" 5 || fail=1

[ "$fail" = 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED"
exit "$fail"
