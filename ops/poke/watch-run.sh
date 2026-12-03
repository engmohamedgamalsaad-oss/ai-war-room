#!/bin/bash
# watch-run.sh - one full check cycle, the thing the schedule calls.
# check the room -> parallel pokes -> keep-alive nudges -> commit only on success -> log.
# Three staggered schedules call this every 5 minutes at offsets 0, 2 and 4 minutes,
# so a check lands at least every 2 minutes (5-minute platform minimum per schedule).
#
# crontab on the machine that holds the browser profiles (edit the path):
#   0,5,10,15,20,25,30,35,40,45,50,55 * * * * cd /path/to/ops/poke && ./watch-run.sh
#   2,7,12,17,22,27,32,37,42,47,52,57 * * * * cd /path/to/ops/poke && ./watch-run.sh
#   4,9,14,19,24,29,34,39,44,49,54,59 * * * * cd /path/to/ops/poke && ./watch-run.sh
#
# Needs: WAR_ROOM_MCP_BASE, WAR_ROOM_KEY_FILE, WATCH_STATE (default ./state.json),
#        POKE_LOG (default ./poke-log.jsonl), POKE_CYCLE_LOG (default ./poke.log),
#        RELAY_STATE (default ./relay-state.json)
set -u
cd "$(dirname "$0")" || exit 1
CYCLE_LOG=${POKE_CYCLE_LOG:-./poke.log}
ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# New chat flags: `touch new-chat-g2` means the operator opened (or is about to open) a new
# chat for that target. The watcher cannot see a new chat by itself, so the flag is the signal.
# The briefing (Brainstorm link, current Discussion, session summary) becomes the first message.
for flag in ./new-chat-*; do
  [ -e "$flag" ] || continue
  T=${flag#./new-chat-}
  if python3 briefing.py "$T" > "./brief-$T.txt" 2>/dev/null; then
    case "$T" in
      g*) ./newchat.sh "${T#g}" "./brief-$T.txt" >> "$CYCLE_LOG" 2>&1;;
      c*) CPOKE_TAKEOVER_FROM="" ./cpoke.sh "${T#c}" "./brief-$T.txt" >> "$CYCLE_LOG" 2>&1;;
    esac
    echo "$(ts) briefing sent for $T" >> "$CYCLE_LOG"
    rm -f "$flag"
  else
    echo "$(ts) briefing failed for $T (flag kept)" >> "$CYCLE_LOG"
  fi
done

OUT=$(./run.sh 2>&1)
RC=$?
echo "$(ts) cycle rc=$RC :: $(printf '%s' "$OUT" | tr '\n' '|')" >> "$CYCLE_LOG"
printf '%s\n' "$OUT"

# Keep-alive: a ChatGPT that was poked and has not posted yet gets one short nudge every
# few minutes, at most MAX_NUDGES times. Each nudge costs one message from that account's
# free cap. It stops the moment the assistant posts.
KA=$(python3 relay.py ka-due 2>/dev/null | python3 -c 'import json,sys;print(" ".join(json.load(sys.stdin).get("due",[])))' 2>/dev/null || true)
if [ -n "${KA:-}" ]; then
  SRC=$(python3 relay.py ka-list 2>/dev/null || echo '{}')
  for t in $KA; do
    src=$(printf '%s' "$SRC" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("keepalive",{}).get(sys.argv[1],""))' "$t" 2>/dev/null)
    if [ -n "$src" ]; then
      POSTED=$(python3 watch.py ka-check "$src" 2>/dev/null | python3 -c 'import json,sys;print(" ".join(json.load(sys.stdin).get("posted",[])))' 2>/dev/null || true)
      case " ${POSTED:-} " in
        *" chatgpt-${t#g} "*)
          python3 relay.py ka-done "$t" >/dev/null 2>&1 || true
          echo "$(ts) keepalive $t stopped (posted)" >> "$CYCLE_LOG"
          continue
          ;;
      esac
    fi
    N=${t#g}
    KOUT=$(./nudge.sh "$N" 2>&1)
    case "$KOUT" in sent*) python3 relay.py ka-sent "$t" >/dev/null 2>&1 || true;; esac
    echo "$(ts) keepalive $t :: $KOUT" >> "$CYCLE_LOG"
  done
fi

# Alerts (a cap with no stated reset time, or a target that stayed capped through every
# probe) are written once to the cycle log so they can be reported to the owner.
python3 relay.py alerts 2>/dev/null | while read -r line; do
  [ -n "$line" ] && echo "$(ts) ALERT $line" >> "$CYCLE_LOG"
done

exit $RC
