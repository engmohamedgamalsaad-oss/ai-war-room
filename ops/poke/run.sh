#!/bin/bash
# Parallel poke runner with a per-poke timing log.
# usage: ./run.sh
# One `watch.py check`, then every target is poked on its own browser profile.
# Profiles map to browser configs (config-b / config-c / config-h); one saving browser per
# config, so targets that share a config run one after another, and different configs run
# at the same time. Nothing is committed unless every poke printed "sent".
set -u
cd "$(dirname "$0")"
LOG=${POKE_LOG:-./poke-log.jsonl}
export POKE_LOG=$LOG

PLAN=$(python3 watch.py check) || { echo "FAIL-check"; exit 1; }
echo "$PLAN"
POKE=$(printf '%s' "$PLAN" | python3 -c 'import json,sys;print(" ".join(json.load(sys.stdin).get("poke",[])))')
LATEST=$(printf '%s' "$PLAN" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("latest",0))')
[ -z "$POKE" ] && { python3 watch.py commit "$LATEST" >/dev/null; echo "no-poke"; exit 0; }
IDS=$(printf '%s' "$PLAN" | python3 -c 'import json,sys;print(json.dumps(json.load(sys.stdin).get("ids",{})))')

group_of() { case "$1" in g2|c4) echo config-c;; g3|c3) echo config-h;; g4|c2) echo config-b;; *) echo config-unknown;; esac; }

declare -A GROUPS
for t in $POKE; do GROUPS[$(group_of "$t")]="${GROUPS[$(group_of "$t")]:-} $t"; done

fail=0
pids=""
for g in "${!GROUPS[@]}"; do
  ( for t in ${GROUPS[$g]}; do
      n=${t#?}; start=$(python3 -c 'import time;print(int(time.time()*1000))')
      case $t in
        g*) sc=./poke.sh; out=$(./poke.sh "$n" 2>&1);; c*) sc=./cpoke.sh; out=$(./cpoke.sh "$n" 2>&1);;
      esac
      mid=$(printf '%s' "$IDS" | python3 -c 'import json,sys;print(json.load(sys.stdin).get(sys.argv[1],""))' "$t")
      python3 log.py "$t" "$sc" "$start" "$out" "$mid" "$g" >/dev/null
      echo "$t $out"
      case "$out" in sent*) ;; *) exit 1;; esac
    done ) &
  pids="$pids $!"
done
for p in $pids; do wait $p || fail=1; done

if [ $fail -eq 0 ]; then python3 watch.py commit "$LATEST" >/dev/null; echo "committed $LATEST"; else echo "FAIL-poke (not committed)"; exit 1; fi
