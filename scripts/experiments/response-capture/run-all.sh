#!/usr/bin/env bash
# V0 EXPERIMENT ONLY. The whole matrix, one fresh container per row. Appends one JSON line per run to $OUT
# (default ./v0-results.jsonl, run from the repo root). Sequential on purpose (CPU-limited containers, clean memory peaks).
#   bash scripts/experiments/response-capture/run-all.sh            # everything
#   REPEATS=3 bash .../run-all.sh                                   # memory rows repeated (default 3)
set -uo pipefail
OUT="${OUT:-v0-results.jsonl}"; REPEATS="${REPEATS:-3}"
RC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/run-container.sh"
row() { # scenario arm [opts]
  local line; line=$(bash "$RC" "$@" | tr '\n' '\t')
  local res="${line%%$'\t'CONTAINER*}"; local cont="${line##*CONTAINER }"
  if [[ "$res" != RESULT* ]]; then echo "{\"scenario\":\"$1\",\"arm\":\"$2\",\"opts\":${3:-{\}},\"failed\":\"no RESULT line\",\"container\":${cont%$'\t'}}" >> "$OUT"; echo "FAILED $*"; return; fi
  echo "${res#RESULT } " | python3 -c "
import sys, json
d = json.loads(sys.stdin.read()); d['container'] = json.loads('''${cont%$'\t'}''' or '{}'); print(json.dumps(d))" >> "$OUT"
  echo "ok $*"
}
: > "$OUT"
# --- functional rows, one each
for s in ident oversize huge gzip cl many lines evict redirect empty text endless busy elig cookie; do row $s baseline; row $s capture; done
row evict capture-late
row ident capture-late; row ident refetch-control; row ident pwbody
row many capture '{"caps":{"perScan":104857600}}'
row busy capture-late; row evict capture-late-clear; row ident capture-late-clear; row redirect capture-late-clear
row elig capture-detach; row elig capture-throw
row ident capture '{"caps":{"bufferTotal":1024,"bufferResource":1024}}'
# --- memory rows: repeats (spread), baseline vs capture vs the rejected approaches
for i in $(seq "$REPEATS"); do
  for s in huge endless many gzip; do row $s baseline; row $s capture; done
  row huge naive; row huge stream; row endless stream
done
echo "done: $(wc -l < "$OUT") rows in $OUT"
