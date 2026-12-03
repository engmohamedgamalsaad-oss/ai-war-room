#!/bin/bash
# usage: poke.sh N   ChatGPT poke for chatgpt-N. Browser lease id for that target is in ./leases/gN.
# Needs ./pk.txt (poke prompt). Prints "sent N" or FAIL-*.
N=$1; L=$(cat ./leases/g$N); P=$(cat "${POKE_PROMPT:-./pk.txt}" | sed "s/chatgpt-N/chatgpt-$N/")
tools cloud_browser navigate --lease-id $L --url https://chatgpt.com/ >/dev/null; sleep 12
T=$(tools cloud_browser find --lease-id $L --query 'chat message input textbox' --json | jq -r '[.[]|select(.role=="textbox")][0].ref')
tools cloud_browser click --lease-id $L --ref $T >/dev/null
tools cloud_browser form-input --lease-id $L --mode keystrokes --ref $T --value '@War Room' >/dev/null; sleep 2
S=$(tools cloud_browser read-page --lease-id $L | grep "button \"War Room (chatgpt-$N)" | grep -o 'ref=n[0-9]*' | head -1 | cut -d= -f2)
[ -z "$S" ] && { echo "FAIL-nochip $N $(date -u +%Y-%m-%dT%H:%M:%SZ)"; exit 1; }
tools cloud_browser click --lease-id $L --ref $S >/dev/null; sleep 1
tools cloud_browser form-input --lease-id $L --mode keystrokes --value " $P" --tab-id 1 >/dev/null; sleep 1
B=$(tools cloud_browser read-page --lease-id $L | grep 'button "Send"' | grep -o 'ref=n[0-9]*' | head -1 | cut -d= -f2)
[ -z "$B" ] && { echo "FAIL-nosend $N $(date -u +%Y-%m-%dT%H:%M:%SZ)"; exit 1; }
tools cloud_browser click --lease-id $L --ref $B >/dev/null; echo "sent $N $(date -u +%Y-%m-%dT%H:%M:%SZ)"
