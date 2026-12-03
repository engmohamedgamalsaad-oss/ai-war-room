#!/usr/bin/env python3
"""Write or show one assistant's session summary (done / left / next).

usage:
  summary.py write <assistant> [--done TEXT]... [--left TEXT]... [--next TEXT] [--last-id N] [--discussion URL]
  summary.py show <assistant>
Files live in ops/poke/sessions/<assistant>.md. They stay local: nothing is committed to the
public repo, and briefing.py inlines the summary into the prompt instead of linking it.
"""
import argparse
import datetime
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SESS = os.path.join(HERE, "sessions")


def path(assistant):
    return os.path.join(SESS, assistant + ".md")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    w = sub.add_parser("write")
    w.add_argument("assistant")
    w.add_argument("--done", action="append", default=[])
    w.add_argument("--left", action="append", default=[])
    w.add_argument("--next", default="")
    w.add_argument("--last-id", default="")
    w.add_argument("--discussion", default="")
    s = sub.add_parser("show")
    s.add_argument("assistant")
    a = ap.parse_args()

    if a.cmd == "show":
        p = path(a.assistant)
        print(open(p, encoding="utf-8").read() if os.path.exists(p) else "")
        return 0

    os.makedirs(SESS, exist_ok=True)
    ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    lines = ["# Session summary %s" % a.assistant, "- updated: %s" % ts]
    if a.discussion:
        lines.append("- discussion: %s" % a.discussion)
    if a.last_id:
        lines.append("- last room message: #%s" % a.last_id)
    lines.append("## Done")
    lines += ["- " + d for d in a.done] or ["- (nothing recorded)"]
    lines.append("## Left")
    lines += ["- " + l for l in a.left] or ["- (nothing recorded)"]
    lines += ["## Next", "- " + (a.next or "(nothing recorded)")]
    open(path(a.assistant), "w", encoding="utf-8").write("\n".join(lines) + "\n")
    print(path(a.assistant))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
