#!/bin/bash
# usage: newchat.sh N   open a NEW chat in chatgpt-N's account and hand it the state note.
# Use when the current chat is long or ChatGPT itself asks for a new chat: the new chat
# forgets everything, so it reads the room and the newest "[state] chatgpt-N" note first.
# Prints "sent N <UTC>" or FAIL-*.
N=$1
L=$(cat ./leases/g$N)
PF=${2:-${POKE_PROMPT:-./pk-state.txt}}
P=$(tr '\n' ' ' < "$PF" | sed "s/chatgpt-N/chatgpt-$N/g")

tools cloud_browser navigate --lease-id "$L" --url https://chatgpt.com/ >/dev/null 2>&1; sleep 10
# New chat: the sidebar button. Element lookup by text, no screen coordinates.
NC=$(tools cloud_browser find --lease-id "$L" --query 'New chat' --json | jq -r '[.[]|select((.text // "")|test("New chat";"i"))][0].ref // empty')
if [ -n "$NC" ]; then
  tools cloud_browser click --lease-id "$L" --ref "$NC" >/dev/null; sleep 4
fi
T=$(tools cloud_browser find --lease-id "$L" --query 'chat message input textbox' --json | jq -r '[.[]|select(.role=="textbox")][0].ref // empty')
[ -z "$T" ] && { echo "FAIL-noinput $N $(date -u +%Y-%m-%dT%H:%M:%SZ)"; exit 1; }
tools cloud_browser click --lease-id "$L" --ref "$T" >/dev/null
tools cloud_browser form-input --lease-id "$L" --mode keystrokes --ref "$T" --value "$P" >/dev/null; sleep 1
B=$(tools cloud_browser read-page --lease-id "$L" | grep 'button "Send"' | grep -o 'ref=n[0-9]*' | head -1 | cut -d= -f2)
[ -z "$B" ] && { echo "FAIL-nosend $N $(date -u +%Y-%m-%dT%H:%M:%SZ)"; exit 1; }
tools cloud_browser click --lease-id "$L" --ref "$B" >/dev/null
echo "sent $N new-chat $(date -u +%Y-%m-%dT%H:%M:%SZ)"
