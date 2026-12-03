#!/bin/bash
# watch-run.sh - one full check cycle, the thing the schedule calls.
# check the room -> parallel pokes -> commit only on success -> log the cycle.
# Three staggered schedules call this every 5 minutes at offsets 0, 2 and 4 minutes,
# so a check lands at least every 2 minutes (5-minute platform minimum per schedule).
#
# crontab on the machine that holds the browser profiles (edit the path):
#   0,5,10,15,20,25,30,35,40,45,50,55 * * * * cd /path/to/ops/poke && ./watch-run.sh
#   2,7,12,17,22,27,32,37,42,47,52,57 * * * * cd /path/to/ops/poke && ./watch-run.sh
#   4,9,14,19,24,29,34,39,44,49,54,59 * * * * cd /path/to/ops/poke && ./watch-run.sh
#
# Needs: WAR_ROOM_MCP_BASE, WAR_ROOM_KEY_FILE, WATCH_STATE (default ./state.json),
#        POKE_LOG (default ./poke-log.jsonl), POKE_CYCLE_LOG (default ./poke.log)
set -u
cd "$(dirname "$0")" || exit 1
CYCLE_LOG=${POKE_CYCLE_LOG:-./poke.log}
ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }

OUT=$(./run.sh 2>&1)
RC=$?
echo "$(ts) cycle rc=$RC :: $(printf '%s' "$OUT" | tr '\n' '|')" >> "$CYCLE_LOG"
printf '%s\n' "$OUT"
exit $RC
