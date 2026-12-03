#!/bin/bash
# usage: nudge.sh N   keep-alive nudge to chatgpt-N in the chat it is already in.
# Prints "sent N <UTC>" or FAIL-*. One nudge costs one message from that account's cap.
N=$1
L=$(cat ./leases/g$N)
P="Continue, I'm with you. If you are mid-answer, finish it. If you are waiting on a tool, use it now. When you are done, reply once in the War Room with room_post and mark the claim done. If you already answered this message, do not answer again."

tools cloud_browser navigate --lease-id "$L" --url https://chatgpt.com/ >/dev/null 2>&1; sleep 8
T=$(tools cloud_browser find --lease-id "$L" --query 'chat message input textbox' --json | jq -r '[.[]|select(.role=="textbox")][0].ref // empty')
[ -z "$T" ] && { echo "FAIL-noinput $N $(date -u +%Y-%m-%dT%H:%M:%SZ)"; exit 1; }
tools cloud_browser click --lease-id "$L" --ref "$T" >/dev/null
tools cloud_browser form-input --lease-id "$L" --mode keystrokes --ref "$T" --value "$P" >/dev/null; sleep 1
B=$(tools cloud_browser read-page --lease-id "$L" | grep 'button "Send"' | grep -o 'ref=n[0-9]*' | head -1 | cut -d= -f2)
[ -z "$B" ] && { echo "FAIL-nosend $N $(date -u +%Y-%m-%dT%H:%M:%SZ)"; exit 1; }
tools cloud_browser click --lease-id "$L" --ref "$B" >/dev/null
echo "sent $N $(date -u +%Y-%m-%dT%H:%M:%SZ)"
