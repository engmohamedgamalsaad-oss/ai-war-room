#!/bin/bash
# Parallel poke runner with a per-poke timing log.
# usage: ./run.sh
# One `watch.py check`, then every target is poked on its own browser profile.
# A browser config has one saving browser, so targets that share a config run one after
# another and different configs run at the same time. Nothing is committed unless every
# poke printed "sent".
#
# Relay: if a Claude account is capped (cpoke.sh exits 3), the message is handed to the
# next Claude in the rotation and the capped one is re-poked when its plan refills
# (relay.py records the reopen time; the next cycles pick it up through `relay.py due`).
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

# Reopen wakes: a capped Claude whose reset time has passed is poked again, even when
# nothing new is addressed to it.
DUE=$(python3 relay.py due 2>/dev/null | python3 -c 'import json,sys;print(" ".join(json.load(sys.stdin).get("due",[])))' 2>/dev/null || true)
if [ -n "${DUE:-}" ]; then
  echo "due-resume: $DUE"
  POKE="$POKE $DUE"
fi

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
    rc=0
    case "$t" in
      g*) sc=./poke.sh;  out=$(./poke.sh  "$n" 2>&1) || rc=$?;;
      c*) sc=./cpoke.sh; out=$(./cpoke.sh "$n" 2>&1) || rc=$?;;
      *)  echo "$t FAIL-unknown-target"; return 1;;
    esac
    mid=$(printf '%s' "$IDS" | python3 -c 'import json,sys;print(json.load(sys.stdin).get(sys.argv[1],""))' "$t")

    isprobe=0
    case " ${DUE:-} " in *" $t "*) isprobe=1;; esac

    if [ "$rc" -eq 3 ]; then
      if [ "$isprobe" -eq 1 ]; then python3 relay.py probed "$t" >/dev/null 2>&1 || true; fi
      # Capped: hand the work to the next Claude with the state note, keep the reopen time.
      H=$(python3 relay.py handover "c$n" 2>/dev/null)
      nt=$(printf '%s' "$H" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("to",""))' 2>/dev/null)
      if [ -n "$nt" ]; then
        n2=${nt#c}
        start2=$(python3 -c 'import time;print(int(time.time()*1000))')
        rc2=0
        out2=$(./cpoke.sh "$n2" 2>&1) || rc2=$?
        mid2=$(printf '%s' "$IDS" | python3 -c 'import json,sys;print(json.load(sys.stdin).get(sys.argv[1],""))' "$nt")
        python3 log.py "$nt" ./cpoke.sh "$start2" "$out2" "$mid2" "$g" >/dev/null
        out="$out | handover->$nt: $out2"
        if [ "$rc2" -eq 0 ]; then rc=0; else rc=$rc2; fi
      fi
    fi

    python3 log.py "$t" "$sc" "$start" "$out" "$mid" "$g" >/dev/null
    echo "$t $out"
    if [ "$rc" -eq 0 ]; then
      case "$t" in
        g*) if [ -n "$mid" ]; then python3 relay.py ka-add "$t" "$mid" >/dev/null 2>&1 || true; fi;;
        *)  python3 relay.py done "$t" >/dev/null 2>&1 || true;;
      esac
    fi
    [ "$rc" -eq 0 ] || return 1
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
  for t in ${DUE:-}; do python3 relay.py done "$t" >/dev/null; done
  echo "committed $LATEST"
else
  echo "FAIL-poke (not committed)"
  exit 1
fi
