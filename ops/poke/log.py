#!/usr/bin/env python3
"""Append one JSON line per poke to the timing log.

usage: log.py <target> <script> <start_ms> <result> [<message_id>] [<group>]
"""
import json, os, sys, time

target = sys.argv[1]
script = sys.argv[2]
start_ms = int(sys.argv[3])
result = (sys.argv[4] if len(sys.argv) > 4 else "").strip()[:200]
message_id = sys.argv[5] if len(sys.argv) > 5 else ""
group = sys.argv[6] if len(sys.argv) > 6 else ""

path = os.environ.get("POKE_LOG", "./poke-log.jsonl")
rec = {
    "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "target": target,
    "group": group,
    "script": os.path.basename(script),
    "message_id": message_id,
    "result": result,
    "ok": result.startswith("sent"),
    "duration_ms": int(time.time() * 1000) - start_ms,
}
with open(path, "a", encoding="utf-8") as fh:
    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
print(json.dumps(rec, ensure_ascii=False))
