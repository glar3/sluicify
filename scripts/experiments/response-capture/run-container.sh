#!/usr/bin/env bash
# V0 EXPERIMENT ONLY. One scenario x one arm in a FRESH disposable container (memory.peak is a lifetime value, so
# containers are never reused). Run from the repo root:  bash scripts/experiments/response-capture/run-container.sh <scenario> <arm> [optsJson]
# Boundary: `--network none` (no route anywhere; the fixture server is on loopback inside the container), the scanner's
# own hardening flags (read-only root, cap_drop ALL + SYS_CHROOT, seccomp profile, no-new-privileges), sandbox ON.
# Nothing here touches the running stack, any volume, any network of the stack, or the real data.
# Prints the RESULT line plus  CONTAINER {oomKilled, exitCode}  (an OOM kill is a FAILURE row, never a pass).
set -uo pipefail
SCEN="${1:?scenario}"; ARM="${2:-baseline}"; OPTS="${3:-{\}}"
IMAGE="${IMAGE:-sluicifyverify-scanner:latest}"
MEM="${MEM:-2g}"; NAME="sluic-v0-$$-${RANDOM}"
EXP="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -W 2>/dev/null || pwd)"
trap 'docker rm -f "$NAME" >/dev/null 2>&1' EXIT
MSYS_NO_PATHCONV=1 timeout 150 docker run --name "$NAME" --init --network none --read-only --cap-drop ALL --cap-add SYS_CHROOT \
  --security-opt no-new-privileges:true --security-opt seccomp=./docker/seccomp-scanner.json \
  --tmpfs /tmp:size=512m,mode=1777 --shm-size 1g --memory "$MEM" --memory-swap "$MEM" --cpus 1.5 --pids-limit 512 \
  ${EXTRA:-} -v "$EXP:/exp:ro" -e PW_ENTRY=/app/server/node_modules/playwright/index.mjs \
  --entrypoint node "$IMAGE" /exp/run.mjs "$SCEN" "$ARM" "$OPTS" 2>&1 | grep -E "${FILTER:-^(RESULT|Error|.*rror:)}" | head -${HEADN:-5}
echo "CONTAINER $(docker inspect -f '{"oomKilled":{{.State.OOMKilled}},"exitCode":{{.State.ExitCode}}}' "$NAME" 2>/dev/null)"
