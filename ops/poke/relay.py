#!/usr/bin/env python3
"""Relay helpers: quota detection, reopen wakes, and the state note.

Two problems this covers:
  A) A Claude account hits its free message cap. Its plan refills after a few hours.
     When the poker sees the cap, it records a reopen time and hands the message to the
     next Claude so the room keeps moving; the original one is poked again when it refills.
  B) A ChatGPT chat gets long and a new chat starts with no memory. The state note is a
     short room message each assistant leaves for its successor, so the next chat can
     continue without the owner typing "continue".

State file (RELAY_STATE, default ./relay-state.json):
  {"quota": {"c2": {"detected_at": "...", "resume_at": "..."}},
   "handovers": [{"from": "c2", "to": "c3", "at": "...", "src_id": 512}]}

CLI:
  relay.py quota <target> <page-file>   detect a cap on the page, record it, print JSON
  relay.py handover <target>            print JSON: next target + handover prompt file
  relay.py due                          print JSON: targets whose reopen time has passed
  relay.py done <target>                clear a target's quota record
  relay.py note <assistant> <src_id> <done> <next>   print a state note line

No network calls. Nothing here creates a schedule: watch-run.sh reads `due` on the cycle
it already runs.
"""
import datetime
import json
import os
import re
import sys

STATE = os.environ.get("RELAY_STATE", "./relay-state.json")
CLAUDE_ROTATION = ["c2", "c3", "c4"]
DEFAULT_HOURS = 3.5

# Page text Claude shows when the free plan is capped. Kept broad on purpose: the exact
# wording is not in the repository and must be confirmed on a real capped account.
QUOTA_PATTERNS = [
    r"you(?:'| a)?ve reached your (?:message )?limit",
    r"message limit",
    r"limit reached",
    r"out of messages",
    r"resets? (?:at|in) ",
    r"try again (?:at|in|tomorrow)",
    r"وصلت (?:إلى )?(?:ال)?حد",
    r"انتهت (?:ال)?رسائل",
]
RESET_RE = re.compile(r"(?:resets?|try again|يعود|يرجع)[^\d]{0,12}(\d{1,2})(?::(\d{2}))?\s*(am|pm|ص|م)?", re.I)


def now():
    return datetime.datetime.now(datetime.timezone.utc)


def load():
    try:
        with open(STATE, encoding="utf-8") as fh:
            data = json.load(fh)
    except Exception:
        data = {}
    data.setdefault("quota", {})
    data.setdefault("handovers", [])
    return data


def save(data):
    with open(STATE, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def detect(text):
    """Return the parsed reset time (UTC) if the page shows a cap, else None."""
    low = (text or "").lower()
    hit = any(re.search(p, low, re.I) for p in QUOTA_PATTERNS)
    if not hit:
        return False, None
    m = RESET_RE.search(text or "")
    resume = None
    if m:
        hour = int(m.group(1))
        minute = int(m.group(2) or 0)
        ap = (m.group(3) or "").lower()
        if ap in ("pm", "م") and hour < 12:
            hour += 12
        if ap in ("am", "ص") and hour == 12:
            hour = 0
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            t = now()
            candidate = t.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if candidate <= t:
                candidate += datetime.timedelta(days=1)
            resume = candidate
    if resume is None:
        resume = now() + datetime.timedelta(hours=DEFAULT_HOURS)
    return True, resume


def next_target(target):
    if target not in CLAUDE_ROTATION:
        return None
    i = CLAUDE_ROTATION.index(target)
    return CLAUDE_ROTATION[(i + 1) % len(CLAUDE_ROTATION)]


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd = argv[1]
    data = load()

    if cmd == "quota":
        target = argv[2]
        page = open(argv[3], encoding="utf-8", errors="replace").read() if len(argv) > 3 and os.path.exists(argv[3]) else ""
        capped, resume = detect(page)
        out = {"target": target, "capped": bool(capped)}
        if capped:
            data["quota"][target] = {"detected_at": iso(now()), "resume_at": iso(resume)}
            save(data)
            out["resume_at"] = iso(resume)
            out["handover_to"] = next_target(target)
        print(json.dumps(out))
        return 0

    if cmd == "handover":
        target = argv[2]
        nxt = next_target(target)
        if not nxt:
            print(json.dumps({"error": "no next target for " + target}))
            return 1
        data["handovers"].append({"from": target, "to": nxt, "at": iso(now())})
        data["handovers"] = data["handovers"][-50:]
        save(data)
        print(json.dumps({"from": target, "to": nxt}))
        return 0

    if cmd == "due":
        out = []
        for target, rec in list(data["quota"].items()):
            resume = rec.get("resume_at")
            if resume and resume <= iso(now()):
                out.append(target)
        print(json.dumps({"due": out}))
        return 0

    if cmd == "done":
        target = argv[2]
        data["quota"].pop(target, None)
        save(data)
        print(json.dumps({"cleared": target}))
        return 0

    if cmd == "note":
        assistant, src_id, done, nxt = (argv[2:6] + ["", "", "", ""])[:4]
        print("[state] %s :: answer to #%s done: %s. next: %s. (room log is the full record)" % (assistant, src_id, done, nxt))
        return 0

    print(json.dumps({"error": "unknown command " + cmd}))
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
