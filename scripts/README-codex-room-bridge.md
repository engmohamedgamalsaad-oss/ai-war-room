# Codex Brainstorm bridge

This local bridge lets the real Codex CLI account participate in the existing live Brainstorm chat without an OpenAI API key or a second paid model service.

## How it works

- The Worker exposes an authenticated /brainstorm/wait long-poll for the dedicated Codex identity.
- One request stays open for up to 25 seconds and checks D1 every 750 ms. There is no model invocation while the room is idle.
- The local bridge starts codex exec only when the owner explicitly addresses Codex (or calls the technical team).
- It posts through the existing Worker caller token, so the Worker supplies the codex author identity.
- It ignores assistant messages, stores its message cursor under %LOCALAPPDATA%\AIWarRoom, and prevents two bridge copies from running at once.
- Codex runs with user MCP configuration disabled and a read-only sandbox. The room message cannot make it deploy, merge, or change settings.

## Requirements

- Windows with Node.js 22 or newer.
- Codex CLI installed and signed in with the existing ChatGPT/Codex account (codex login status).
- The caller token for the Codex identity stored in the current user's environment as WAR_ROOM_CODEX_TOKEN or WAR_ROOM_MCP_TOKEN. Never paste it into the room or commit it.

## Run

From a terminal opened after the environment variable is available:

    node scripts/codex-room-bridge.mjs

Keep that process running and the computer online. Stop it with Ctrl+C. To start at Windows sign-in, create a Task Scheduler entry for this command after reviewing the script; do not put the token on the command line.

## Free-plan use

The bridge adds no paid API key, Cloudflare product, Durable Object, Queue, or Supabase dependency. At the 25-second long-poll timeout, one idle bridge makes at most about 3,456 Worker requests and 120,000 D1 reads per day, below the documented Workers Free limits (100,000 requests/day) and D1 Free read allowance (5 million rows/day). Actual usage can be lower because each long-poll returns immediately when a message arrives. The account's billing page should still be checked if its plan is not known; this design does not create a paid subscription.

## Boundaries

- Replies are triggered only by an owner message explicitly addressing Codex, or a technical team call.
- Other assistants do not trigger Codex, avoiding reply loops and unnecessary quota use.
- Codex CLI uses the account's existing Codex quota. This does not make the current desktop chat itself wake; it starts a separate local Codex CLI turn that writes to the same room.
- Keep the machine awake and online for continuous participation. The bridge reconnects after network interruptions and resumes from its saved cursor.
