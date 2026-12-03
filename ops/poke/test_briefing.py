#!/usr/bin/env python3
"""Offline checks for briefing.py and summary.py. No network.

usage: python3 test_briefing.py
"""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def run(script, *args, env=None):
    e = dict(os.environ)
    if env:
        e.update(env)
    return subprocess.run([sys.executable, os.path.join(HERE, script)] + list(args),
                          capture_output=True, text=True, env=e).stdout


def main():
    ok = True

    def check(name, cond, info=""):
        nonlocal ok
        ok = ok and cond
        print(("PASS " if cond else "FAIL ") + name + ((" " + info) if info and not cond else ""))

    # clean slate for the test assistant
    sess = os.path.join(HERE, "sessions")
    os.makedirs(sess, exist_ok=True)
    path = os.path.join(sess, "chatgpt-9.md")
    if os.path.exists(path):
        os.remove(path)

    b = run("briefing.py", "chatgpt-9")
    check("briefing has the Brainstorm link", "BRAINSTORM.md" in b, b[:200])
    check("briefing has the room page", "ai-war-room/room/" in b, b[:200])
    check("briefing has the wake discussion", "discussions/16" in b, b[:200])
    check("briefing says what to do with the room", "room_claim" in b and "[state] chatgpt-9" in b, b[-200:])

    run("summary.py", "write", "chatgpt-9", "--done", "answered #512", "--left", "#516", "--next", "read #516")
    b = run("briefing.py", "chatgpt-9")
    check("briefing inlines the session summary", "answered #512" in b, b[-300:])
    check("summary keeps done/left/next", "## Done" in run("summary.py", "show", "chatgpt-9"))

    b = run("briefing.py", "claude-9", "--cover", "claude-2")
    check("cover briefing names both accounts", "claude-9" in b and "claude-2" in b and "covering" in b, b[:200])
    b = run("briefing.py", "claude-2", "--resume-from", "claude-3")
    check("resume briefing says the plan reset", "reset" in b and "claude-3" in b, b[:200])
    b = run("briefing.py", "chatgpt-9", "--question", "reply to #516")
    check("question is appended last", b.strip().endswith("reply to #516"), b[-100:])

    # discussion link override
    b = run("briefing.py", "chatgpt-9", env={"DISCUSSION_URL": "https://example.invalid/d/1"})
    check("discussion override is used", "https://example.invalid/d/1" in b, b[:200])

    print("RESULT", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
