#!/bin/bash
# Parallel poke runner with a per-poke timing log.
# usage: ./run.sh
# One `watch.py check`, then every target is poked on its own browser profile.
# A browser config has one saving browser, so targets that share a config run one after
# another and different configs run at the same time. Nothing is committed unless every
# poke printed "sent".
set -u
cd "$(dirname "$0")" || exit 1
export POKE_LOG=${POKE_LOG:-./poke-log.jsonl}

PLAN=$(python3 watch.py check) || { echo "FAIL-check"; exit 1; }
echo "$PLAN"
case "$PLAN" in
  \{*) ;;
  init*) echo "init (first run, nothing to poke)"; exit 0;;
  *) echo "FAIL-check-unexpected-output"; exit 1;;
esac

POKE=$(printf '%s' "$PLAN" | python3 -c 'import json,sys;print(" ".join(json.load(sys.stdin).get("poke",[])))')
LATEST=$(printf '%s' "$PLAN" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("latest",0))')
IDS=$(printf '%s' "$PLAN" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(json.dumps(d.get("sources") or d.get("ids") or {}))')

if [ -z "$POKE" ]; then
  python3 watch.py commit "$LATEST" >/dev/null
  echo "no-poke"
  exit 0
fi

GB=""
GC=""
GH=""
GU=""
for t in $POKE; do
  case "$t" in
    g4|c2) GB="$GB $t";;
    g2|c4) GC="$GC $t";;
    g3|c3) GH="$GH $t";;
    *)     GU="$GU $t";;
  esac
done

run_group() {
  g=$1
  shift
  for t in "$@"; do
    n=${t#?}
    start=$(python3 -c 'import time;print(int(time.time()*1000))')
    case "$t" in
      g*) sc=./poke.sh;  out=$(./poke.sh  "$n" 2>&1);;
      c*) sc=./cpoke.sh; out=$(./cpoke.sh "$n" 2>&1);;
      *)  echo "$t FAIL-unknown-target"; return 1;;
    esac
    mid=$(printf '%s' "$IDS" | python3 -c 'import json,sys;print(json.load(sys.stdin).get(sys.argv[1],""))' "$t")
    python3 log.py "$t" "$sc" "$start" "$out" "$mid" "$g" >/dev/null
    echo "$t $out"
    case "$out" in sent*) ;; *) return 1;; esac
  done
}

JOBS=()
if [ -n "$GB" ]; then run_group config-b $GB & JOBS+=($!); fi
if [ -n "$GC" ]; then run_group config-c $GC & JOBS+=($!); fi
if [ -n "$GH" ]; then run_group config-h $GH & JOBS+=($!); fi
if [ -n "$GU" ]; then run_group config-unknown $GU & JOBS+=($!); fi

fail=0
for p in "${JOBS[@]}"; do wait "$p" || fail=1; done

if [ $fail -eq 0 ]; then
  python3 watch.py commit "$LATEST" >/dev/null
  echo "committed $LATEST"
else
  echo "FAIL-poke (not committed)"
  exit 1
fi
