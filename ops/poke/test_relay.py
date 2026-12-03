#!/usr/bin/env python3
"""Offline checks for ops/poke/relay.py. No network, no room key, no browser.

usage: python3 test_relay.py
"""
import json
import os
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import relay  # noqa: E402

TMP = tempfile.mkdtemp()
ENV = dict(os.environ, RELAY_STATE=os.path.join(TMP, "relay-state.json"))


def run(*args):
    out = subprocess.run([sys.executable, os.path.join(HERE, "relay.py")] + list(args),
                         capture_output=True, text=True, env=ENV)
    return out.stdout.strip()


def page(text):
    path = os.path.join(TMP, "page.txt")
    open(path, "w").write(text)
    return path


def main():
    ok = True

    def check(name, cond, info=""):
        nonlocal ok
        ok = ok and cond
        print(("PASS " if cond else "FAIL ") + name + ((" " + info) if info and not cond else ""))

    # --- detection -----------------------------------------------------------
    capped, resume = relay.detect("You've reached your message limit. Resets at 6:30 PM.")
    check("english cap with a time", capped and resume is not None, str(resume))
    capped, resume = relay.detect("وصلت إلى الحد المسموح، يرجع 9:15 م")
    check("arabic cap with a time", capped and resume is not None, str(resume))
    capped, resume = relay.detect("Sure, here is the answer about the room.")
    check("normal reply is not a cap", capped is False and resume is None)
    capped, resume = relay.detect("You've reached your limit.")
    check("cap with no time gives no resume (no guessing)", capped is True and resume is None)

    # --- rotation and prompts ------------------------------------------------
    check("rotation c2 -> c3", relay.next_target("c2") == "c3")
    check("rotation c4 -> c2", relay.next_target("c4") == "c2")
    check("no rotation for chatgpt", relay.next_target("g2") is None)
    tp = relay.takeover_prompt("c2", "c3", "512")
    check("takeover prompt names both accounts", "claude-2" in tp and "claude-3" in tp, tp[:120])
    check("takeover prompt names the message", "#512" in tp, tp[:120])
    check("takeover prompt asks for a state note", "[state] claude-3" in tp, tp[:160])

    # --- known reset: record, due, done -------------------------------------
    rec = json.loads(run("quota", "c2", page("You've reached your message limit. Resets at 11:59 PM."), "512"))
    check("known cap records a resume", rec.get("capped") is True and bool(rec.get("resume_at")), str(rec))
    check("known cap hands over to c3", rec.get("handover_to") == "c3", str(rec))
    check("known cap is not due yet", json.loads(run("due"))["due"] == [], run("due"))
    check("done clears it", json.loads(run("done", "c2")).get("cleared") == "c2")

    # --- unknown reset: no guess, probe schedule, give up after the probes ---
    rec = json.loads(run("quota", "c3", page("You've reached your limit."), "520"))
    check("unknown cap has no resume time", rec.get("resume_at") is None, str(rec))
    check("unknown cap schedules a probe", bool(rec.get("probe_at")), str(rec))
    check("unknown cap raises an alert", bool(rec.get("alert")), str(rec))
    alerts = run("alerts")
    check("alert is readable once", "no reset time" in alerts, alerts)
    check("alerts cleared after reading", run("alerts") == "")

    state = json.load(open(ENV["RELAY_STATE"]))
    state["quota"]["c3"]["next_probe_at"] = "2026-01-01T00:00:00Z"
    json.dump(state, open(ENV["RELAY_STATE"], "w"))
    check("probe is due when its time passes", json.loads(run("due"))["due"] == ["c3"], run("due"))

    p1 = json.loads(run("probed", "c3"))
    check("first probe keeps it unknown", p1.get("state") == "unknown" and bool(p1.get("next_probe_at")), str(p1))
    state = json.load(open(ENV["RELAY_STATE"]))
    state["quota"]["c3"]["next_probe_at"] = "2026-01-01T00:00:00Z"
    json.dump(state, open(ENV["RELAY_STATE"], "w"))
    run("probed", "c3")
    state = json.load(open(ENV["RELAY_STATE"]))
    state["quota"]["c3"]["next_probe_at"] = "2026-01-01T00:00:00Z"
    json.dump(state, open(ENV["RELAY_STATE"], "w"))
    p3 = json.loads(run("probed", "c3"))
    check("after the last probe it gives up", p3.get("state") == "giveup", str(p3))
    check("a given-up target is not due again", json.loads(run("due"))["due"] == [], run("due"))
    check("give-up raises an alert", "needs the owner" in run("alerts"))
    run("done", "c3")

    # --- keep-alive ----------------------------------------------------------
    run("ka-add", "g2", "530")
    kl = json.loads(run("ka-list"))["keepalive"]
    check("keep-alive remembers the message", kl.get("g2") == "530", str(kl))
    check("not due before the cadence", json.loads(run("ka-due"))["due"] == [], run("ka-due"))
    state = json.load(open(ENV["RELAY_STATE"]))
    state["keepalive"]["g2"]["poked_at"] = "2026-01-01T00:00:00Z"
    json.dump(state, open(ENV["RELAY_STATE"], "w"))
    check("due after the cadence", json.loads(run("ka-due"))["due"] == ["g2"], run("ka-due"))
    for i in range(relay.MAX_NUDGES):
        state = json.load(open(ENV["RELAY_STATE"]))
        state["keepalive"]["g2"]["poked_at"] = "2026-01-01T00:00:00Z"
        state["keepalive"]["g2"]["last_nudge_at"] = "2026-01-01T00:00:00Z"
        json.dump(state, open(ENV["RELAY_STATE"], "w"))
        run("ka-sent", "g2")
    check("stops after the nudge cap", json.loads(run("ka-due"))["due"] == [], run("ka-due"))
    run("ka-done", "g2")
    check("ka-done clears it", json.loads(run("ka-list"))["keepalive"] == {}, run("ka-list"))

    # --- state note ----------------------------------------------------------
    note = run("note", "claude-2", "512", "posted reply", "read #513")
    check("state note starts with [state]", note.startswith("[state] claude-2 :: "), note)

    # --- every relay.py call in the scripts resolves --------------------------
    src = open(os.path.join(HERE, "relay.py"), encoding="utf-8").read()
    dispatch = set(re.findall(r'cmd == "([a-z-]+)"', src))
    used = set()
    for script in ("run.sh", "watch-run.sh", "cpoke.sh"):
        body = open(os.path.join(HERE, script), encoding="utf-8").read()
        # only real invocations: `python3 relay.py <cmd>`, never a comment that mentions it
        code = "\n".join(ln for ln in body.splitlines() if not ln.lstrip().startswith("#"))
        used |= set(re.findall(r"python3 relay\.py ([a-z][a-z-]*)", code))
    missing = sorted(used - dispatch)
    check("every relay.py call in the scripts is a real subcommand", not missing, str(missing))
    documented = set(re.findall(r"^\s+relay\.py ([a-z][a-z-]*)", src, re.M))
    check("every documented subcommand exists", documented <= dispatch, str(sorted(documented - dispatch)))
    check("the scripts use the relay commands", len(used) >= 8, str(sorted(used)))

    # --- handover (what run.sh calls when a Claude is capped) ----------------
    def reset_quota():
        st = json.load(open(ENV["RELAY_STATE"]))
        st["quota"] = {}
        st["handovers"] = []
        st["alerts"] = []
        json.dump(st, open(ENV["RELAY_STATE"], "w"))

    reset_quota()
    h = json.loads(run("handover", "c4"))
    check("handover c4 wraps to c2", h.get("to") == "c2", str(h))
    reset_quota()
    h = json.loads(run("handover", "c2"))
    check("handover c2 -> c3", h.get("to") == "c3", str(h))
    st = json.load(open(ENV["RELAY_STATE"]))
    check("handover keeps the capped account recorded", st["quota"].get("c2", {}).get("covered_by") == "c3", str(st["quota"]))
    check("handover is logged", len(st.get("handovers", [])) == 1, str(st.get("handovers")))
    reset_quota()
    run("quota", "c3", page("You've reached your message limit. Resets at 11:59 PM."), "512")
    h = json.loads(run("handover", "c2"))
    check("handover skips a Claude that is already capped", h.get("to") == "c4", str(h))
    run("quota", "c4", page("You've reached your message limit."), "513")
    h = json.loads(run("handover", "c2"))
    check("no free account gives no target", h.get("to") is None, str(h))
    check("no free account raises an alert", "nothing to hand over to" in run("alerts"), "no alert")
    reset_quota()

    print("RESULT", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
