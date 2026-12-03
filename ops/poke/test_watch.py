#!/usr/bin/env python3
"""Offline checks for ops/poke/watch.py and run.sh.

No network, no room key, no browser: a local stub MCP server answers room_read and
optionally fails room_claims, so the check path can be exercised without touching the
real room.

usage: python3 test_watch.py
"""
import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))


def mcp_server(claims_available=True, messages=None):
    messages = messages if messages is not None else [
        {"id": 10, "author": "owner", "to": "claude-3", "thread": "general", "body": "x"},
        {"id": 11, "author": "claude-3", "to": None, "thread": "general", "body": "y"},
        {"id": 12, "author": "owner", "to": "all", "thread": "general", "body": "z"},
    ]

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            n = int(self.headers.get("content-length") or 0)
            req = json.loads(self.rfile.read(n) or b"{}")
            name = req.get("params", {}).get("name")
            if name == "room_read":
                after = int(req["params"]["arguments"].get("after") or 0)
                rows = [m for m in messages if m["id"] > after]
                payload = {"messages": rows, "hasMore": False, "nextAfter": messages[-1]["id"] if messages else 0}
            elif name == "room_claims":
                if not claims_available:
                    self.send_response(500)
                    self.end_headers()
                    self.wfile.write(b"no such tool")
                    return
                payload = {"claims": [{"src_id": 10, "state": "handled"}]}
            else:
                self.send_response(400)
                self.end_headers()
                return
            body = json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": json.dumps(payload)}]}}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return H


def run_check(claims_available):
    srv = http.server.HTTPServer(("127.0.0.1", 0), mcp_server(claims_available))
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    tmp = tempfile.mkdtemp()
    key = os.path.join(tmp, "key")
    open(key, "w").write("stub-key")
    state = os.path.join(tmp, "state.json")
    open(state, "w").write(json.dumps({"last": 0}))
    env = dict(os.environ, WAR_ROOM_MCP_BASE=f"http://127.0.0.1:{port}/mcp/room",
               WAR_ROOM_KEY_FILE=key, WATCH_STATE=state)
    p = subprocess.run([sys.executable, os.path.join(HERE, "watch.py"), "check"],
                       capture_output=True, text=True, env=env)
    srv.shutdown()
    return p


def main():
    ok = True

    def check(name, cond, info=""):
        nonlocal ok
        ok = ok and cond
        print(("PASS " if cond else "FAIL ") + name + ((" " + info) if info and not cond else ""))

    p = run_check(True)
    check("check exits 0 with claims available", p.returncode == 0, p.stderr[-300:])
    data = json.loads(p.stdout.strip().splitlines()[-1]) if p.stdout.strip() else {}
    check("claims_checked is true", data.get("claims_checked") is True, p.stdout[-300:])
    check("claimed message is skipped", data.get("sources", {}).get("c3") == 12, str(data.get("sources")))
    check("all-message pokes g2,g3,c2,c3", data.get("poke") == ["c2", "c3", "g2", "g3"], str(data.get("poke")))
    check("sources carry message ids", data.get("sources", {}).get("g2") == 12, str(data.get("sources")))
    check("checked_at present", bool(data.get("checked_at")), str(data))

    p = run_check(False)
    check("check still exits 0 without room_claims", p.returncode == 0, p.stderr[-300:])
    data = json.loads(p.stdout.strip().splitlines()[-1]) if p.stdout.strip() else {}
    check("claims_checked is false", data.get("claims_checked") is False, p.stdout[-300:])
    check("warns on stderr", "room_claims unavailable" in p.stderr, p.stderr[-300:])
    check("still pokes without claim data", "g2" in data.get("poke", []), str(data.get("poke")))
    check("without claims the earlier message wins", data.get("sources", {}).get("c3") == 10, str(data.get("sources")))

    print("RESULT", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
