#!/usr/bin/env python3
"""rem92: every wake prompt points at the one fixed rules place."""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
RULES_URL = "https://raw.githubusercontent.com/engmohamedgamalsaad-oss/ai-war-room/main/room/RULES.md"


def read(name):
    return open(os.path.join(HERE, name), encoding="utf-8").read()


def test_poke_texts():
    for f in ("pk.txt", "pk-state.txt"):
        assert RULES_URL in read(f), f
        assert read(f).strip().startswith("First open the room rules"), f


def test_briefing_starts_with_rules():
    out = subprocess.run([sys.executable, os.path.join(HERE, "briefing.py"), "chatgpt-2"],
                         capture_output=True, text=True, check=True).stdout
    assert RULES_URL in out
    assert out.index(RULES_URL) < out.index("Brainstorm")


def test_relay_prompts_carry_rules():
    sys.path.insert(0, HERE)
    import relay
    assert RULES_URL in relay.resume_prompt("claude-2", "msg-1")
    assert RULES_URL in relay.takeover_prompt("claude-2", "claude-3", "msg-1")


if __name__ == "__main__":
    test_poke_texts()
    test_briefing_starts_with_rules()
    test_relay_prompts_carry_rules()
    print("rules line: ok")
