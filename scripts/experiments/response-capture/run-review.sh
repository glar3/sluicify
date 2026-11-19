#!/usr/bin/env bash
# V0 EXPERIMENT ONLY. The review-round matrix (targeted, not the full first matrix). One fresh container per row.
# Why it exists: capture.mjs changed after review (a double-decision bug found by the fake-session tests, id-reuse and
# late-data rules, a Content-Length cross-check, cache and Vary exclusions, a circuit breaker, bounded URL state), so the
# first round's capture rows describe superseded logic. Baseline, naive, stream, pwbody and refetch-control rows are NOT
# repeated (unchanged code paths); the first round's baselines are reused for old scenarios.
#   OUT=review.jsonl bash scripts/experiments/response-capture/run-review.sh
set -uo pipefail
OUT="${OUT:-v0-review.jsonl}"
RC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/run-container.sh"
row() {
  local line; line=$(bash "$RC" "$@" | tr '\n' '\t')
  local res="${line%%$'\t'CONTAINER*}"; local cont="${line##*CONTAINER }"
  if [[ "$res" != RESULT* ]]; then echo "{\"scenario\":\"$1\",\"arm\":\"$2\",\"opts\":${3:-{\}},\"failed\":\"no RESULT line\",\"container\":${cont%$'\t'}}" >> "$OUT"; echo "FAILED $*"; return; fi
  echo "${res#RESULT } " | python3 -c "
import sys, json
d = json.loads(sys.stdin.read()); d['container'] = json.loads('''${cont%$'\t'}''' or '{}'); print(json.dumps(d))" >> "$OUT"
  echo "ok $*"
}
: > "$OUT"
OLD="ident oversize huge gzip cl many lines evict redirect empty text endless busy elig cookie"
NEW="trickle cache redirbody schemes frames caps endless2 endless3"
for s in $NEW; do row $s baseline; done
for s in $OLD $NEW; do row $s capture; done
row ident capture-late; row busy capture-late; row elig capture-detach; row elig capture-throw
# oracle: does counting from dataReceived ever under-report against what getResponseBody returns?
for s in ident many gzip cl redirect text cache redirbody schemes caps; do row $s audit; done
# measured transient memory around worst-case-escaping 256 KiB bodies
for i in 1 2 3; do row caps amplify; done
# memory spread for the rows where capture does work
for i in 1 2 3; do row many capture; done
for i in 1 2; do row huge capture; row many baseline; done
row gzip capture
echo "done: $(wc -l < "$OUT") rows in $OUT"
