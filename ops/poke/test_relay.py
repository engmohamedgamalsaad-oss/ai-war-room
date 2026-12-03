#!/usr/bin/env python3
"""Offline checks for ops/poke/relay.py. No network, no room key, no browser.

usage: python3 test_relay.py
"""
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import relay  # noqa: E402


def main():
    ok = True

    def check(name, cond, info=""):
        nonlocal ok
        ok = ok and cond
        print(("PASS " if cond else "FAIL ") + name + ((" " + info) if info and not cond else ""))

    # detection
    capped, resume = relay.detect("You've reached your message limit. Resets at 6:30 PM.")
    check("english cap detected", capped is True and resume is not None, str(resume))
    capped, resume = relay.detect("وصلت إلى الحد المسموح، يرجع 9:15 م")
    check("arabic cap detected", capped is True and resume is not None, str(resume))
    capped, resume = relay.detect("Sure, here is the answer to your question about the room.")
    check("normal reply is not a cap", capped is False and resume is None)
    capped, resume = relay.detect("You've reached your limit.")
    check("cap without a time falls back to default", capped is True and resume is not None, str(resume))

    # rotation
    check("rotation c2 -> c3", relay.next_target("c2") == "c3")
    check("rotation c3 -> c4", relay.next_target("c3") == "c4")
    check("rotation c4 -> c2", relay.next_target("c4") == "c2")
    check("no rotation for chatgpt", relay.next_target("g2") is None)

    # state file: quota record, due, handover, done
    tmp = tempfile.mkdtemp()
    env = dict(os.environ, RELAY_STATE=os.path.join(tmp, "relay-state.json"))
    page = os.path.join(tmp, "page.txt")
    open(page, "w").write("You've reached your message limit. Resets at 11:59 PM.")

    out = subprocess.run([sys.executable, os.path.join(HERE, "relay.py"), "quota", "c2", page],
                         capture_output=True, text=True, env=env)
    rec = json.loads(out.stdout)
    check("quota records a resume time", rec.get("capped") is True and bool(rec.get("resume_at")), out.stdout + out.stderr)
    check("quota names the handover target", rec.get("handover_to") == "c3", str(rec))

    out = subprocess.run([sys.executable, os.path.join(HERE, "relay.py"), "due"], capture_output=True, text=True, env=env)
    check("not due before the reset", json.loads(out.stdout)["due"] == [], out.stdout)

    out = subprocess.run([sys.executable, os.path.join(HERE, "relay.py"), "handover", "c2"], capture_output=True, text=True, env=env)
    h = json.loads(out.stdout)
    check("handover c2 -> c3", h.get("from") == "c2" and h.get("to") == "c3", out.stdout)

    out = subprocess.run([sys.executable, os.path.join(HERE, "relay.py"), "done", "c2"], capture_output=True, text=True, env=env)
    check("done clears the quota", json.loads(out.stdout).get("cleared") == "c2", out.stdout)
    out = subprocess.run([sys.executable, os.path.join(HERE, "relay.py"), "due"], capture_output=True, text=True, env=env)
    check("nothing due after clearing", json.loads(out.stdout)["due"] == [], out.stdout)

    # a due record is reported
    state = json.load(open(env["RELAY_STATE"]))
    state["quota"]["c3"] = {"detected_at": "2026-01-01T00:00:00Z", "resume_at": "2026-01-01T00:00:00Z"}
    json.dump(state, open(env["RELAY_STATE"], "w"))
    out = subprocess.run([sys.executable, os.path.join(HERE, "relay.py"), "due"], capture_output=True, text=True, env=env)
    check("past reset time is due", json.loads(out.stdout)["due"] == ["c3"], out.stdout)

    # state note shape
    out = subprocess.run([sys.executable, os.path.join(HERE, "relay.py"), "note", "claude-2", "512", "posted reply", "read #513"],
                         capture_output=True, text=True, env=env)
    check("state note starts with [state]", out.stdout.startswith("[state] claude-2 :: "), out.stdout)

    print("RESULT", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
