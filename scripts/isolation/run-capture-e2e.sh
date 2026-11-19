#!/usr/bin/env bash
# Runs the response-text capture checks that need a real, sandboxed Chromium inside the hardened scanner image:
#   1. all the capture, key ring, store and API tests on Linux (POSIX file modes and symlink checks that Windows skips)
#   2. server/e2e/bodycapture.e2e.js   the real browserScan against a .test fixture site, with and without a fixture list
#   3. server/e2e/bodies-view.e2e.js   hostile text opened in the sandboxed Chromium through the real app
#   4. server/e2e/response-viewer.e2e.js   the whole UI workflow (needs a web build: npm --prefix web run build)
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
trap 'docker rm -f "$NAME-a" "$NAME-b" "$NAME-c" "$NAME-d" "$NAME-e" >/dev/null 2>&1' EXIT
fail=0

run() { # name, env..., -- command...
  local name="$1"; shift
  local envs=()
  while [ "$1" != "--" ]; do envs+=(-e "$1"); shift; done; shift
  MSYS_NO_PATHCONV=1 timeout 240 docker run --name "$NAME-$name" --init --network none --read-only --cap-drop ALL --cap-add SYS_CHROOT \
    --security-opt no-new-privileges:true --security-opt seccomp=./docker/seccomp-scanner.json \
    --tmpfs /tmp:size=512m,mode=1777 --shm-size 1g --memory 2g --memory-swap 2g --cpus 1.5 --pids-limit 512 \
    -v "$ROOT/server/src:/app/server/src:ro" -v "$ROOT/server/test:/app/server/test:ro" -v "$ROOT/server/e2e:/app/server/e2e:ro" -v "$ROOT/web/dist:/app/web/dist:ro" \
    "${envs[@]}" --entrypoint node "$IMAGE" "$@" 2>&1
  local code=$?
  echo "exit=$code oomKilled=$(docker inspect -f '{{.State.OOMKilled}}' "$NAME-$name" 2>/dev/null)"
  docker rm -f "$NAME-$name" >/dev/null 2>&1
  return $code
}
summarize() { grep -E '"(ok|summary|info)"' | sed 's/^/  /'; }

echo "== 1. unit tests on Linux (key ring modes, symlinks, store, boundary)"
out=$(run a -- --test "test/bodi*.test.js" "test/body*.test.js"); echo "$out" | grep -E "^ℹ (tests|pass|fail|skipped)|^✖|exit="; echo "$out" | grep -q "ℹ fail 0" || fail=1

echo "== 2. real browserScan, fixture hosts configured on the scanner"
out=$(run b BODY_CAPTURE_FIXTURE_HOSTS=fx.test -- e2e/bodycapture.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit=" ; echo "$out" | grep -q '"failed":0' || fail=1

echo "== 3. real browserScan, NO fixture list on the scanner (the production default)"
out=$(run c -- e2e/bodycapture.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="; echo "$out" | grep -q '"failed":0' || fail=1

echo "== 4. hostile text in the sandboxed Chromium through the real app"
out=$(run d -- e2e/bodies-view.e2e.js); echo "$out" | summarize; echo "$out" | grep "exit="; echo "$out" | grep -q '"failed":0' || fail=1

echo "== 5. the whole UI workflow in the sandboxed Chromium (opt-in, Response tab, masking, search, keyboard, phone, expiry)"
[ -f "$ROOT/web/dist/index.html" ] || { echo "no web build: run npm --prefix web run build first"; fail=1; }
out=$(run e -- e2e/response-viewer.e2e.js); echo "$out" | grep -E '"(ok|summary|info)"' | sed 's/^/  /' | cut -c1-220; echo "$out" | grep "exit="; echo "$out" | grep -q '"failed":0' || fail=1

[ "$fail" = 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED"
exit "$fail"
