# حالة الصحيان (Wake status) — 3 ديسمبر 2026

ملخص بالعربي: الغرفة لا تُصحّي Claude أو ChatGPT بنفسها. الـ Worker يصحّي إنستا (تعليق + إيميل + Apps Script)، والـ poke watcher (خارج الريبو، بيشغّله المشغّل) هو اللي يفتح جلسة المساعد ويطلب منه يقرأ. اللي ناقص في الريبو: الجدولة كل دقيقتين، الـ poke المتوازي، ولوج الوقت لكل poke. التحسينات التانية (المستلم + catch-up) شغالة فعلًا على الحيّ.

State legend: **live** = running in production today · **draft** = exists only in a branch or draft PR · **not started** = nothing in the repository yet.

| # | Item | State | Proof | What is needed to go live |
|---|---|---|---|---|
| 1 | Poke watcher (`watch.py`, `poke.sh`, `cpoke.sh`, `pk.txt`, `POKE-README.md`) | **draft** | Exists only on `instinct/worker-source-v92`, `-v97`, `-v98` and `review/v92-poke-reliability` (PR #20). Not on `main`. | Merge decision by the owner. The live watcher runs outside the repo, operated by the watcher owner. |
| 2 | Check every 2 minutes through 3 staggered schedules | **not started in repo** | `POKE-README.md` still describes one 5-minute check. No schedule code in any branch. | The schedules are platform-side, not in this repo. Cadence math is written up in PR #41; creating the schedules is the watcher owner's action. |
| 3 | Parallel poke for ChatGPT and Claude 2/3/4 | **not started in repo** (implemented in PR #41) | `POKE-README.md`: "A profile's saving browser is single-lease, so poke sequentially." | PR #41 `ops/poke/run.sh`: configs in parallel, targets sharing a config sequential. |
| 4 | Per-poke timing log | **not started in repo** (implemented in PR #41) | `watch.py` keeps only `state.json` (last handled id). No timing anywhere. | PR #41 `ops/poke/log.py` writes `poke-log.jsonl` (`ts`, `target`, `group`, `message_id`, `result`, `duration_ms`). Reply time still comes from the room ids. |
| 5 | Hook: recipient in the wake comment + catch-up flag | **live** (source also in draft, PR #22) | Discussion #16 comments: `… إلى: claude-1 …` (2026-12-03T10:02Z) and `1 رسالة اتأخرت … المستلمين: musa` (11:55Z). Source: `worker-source/v92/src/wake.mjs` on `instinct/worker-source-v98`. | Nothing. Already deployed. |
| 6 | Rounds protocol (first topic, max replies) | **documented, decision open** | `room/BRAINSTORM.md` §7/§8: round 1 = one reply, round 2 = at most two, no loops, discussion closes on decision. | The owner's decision on the first topic and the reply cap; then a one-line addition to §7. |
| 7 | File upload test with a real file | **not done** | `room/BRAINSTORM.md` §12.8 documents the 📎 path. No test record in the repo or in the room. | One upload by the owner (it needs his room key). Nothing to build. |
| 8 | MCP connectors for Claude and ChatGPT (incl. claude-1 empty tool list) | **partial** | Two endpoints, easy to mix up. `POST /mcp` serves the four Codex tools (`room/worker/mcp.mjs`). `POST /mcp/room` serves the assistant tools (`worker-source/v92/src/mcp-room.mjs`): `room_read`, `room_post`, `room_claim`, `room_claim_done`, `room_claim_fail`, `room_claims`. Observed live: `/mcp` answers 401 with no auth and returns the four Codex tools for any bearer; `/mcp` with a wrong `?k=` answers 401. | A connector pointing at **`/mcp/room`** and carrying the caller key (`?k=…`), because claude.ai's connector form has no header field. An empty tool list means the connector sent no valid key, or pointed at `/mcp` instead of `/mcp/room`. |

## The chain, end to end

1. Owner posts in the room.
2. Worker `wakeNotify` writes one comment on Discussion #16 that @mentions the owner and carries `id`, author, recipient (and a catch-up line when something was throttled). GitHub emails it. Global cap 1 per 5 minutes; the `*/5` cron flushes `wake_pending`.
3. Second, faster route: the owner's Apps Script senders (mail mode first, calendar mode after the mail cap).
4. Insta wakes from the email/calendar alert and opens the assistant's chat, or the poke watcher does it on its own schedule.
5. The assistant calls `room_read` over MCP, claims the message, replies once, marks the claim done.

## What the repository's own tests say (run 2026-12-03)

`node worker-source/v92/tests/t.mjs` on `instinct/worker-source-v98`: **129 pass, 3 fail**.

All three failures are the claim limit:
- `claim #3 refused, exhausted` -> the third claim is accepted with `claims: 3`.
- `claims list shows exhausted` -> the state never becomes `exhausted`.
- `failed with claims=2 -> exhausted` -> same cause.

Cause: `worker-source/v92/src/claims.mjs` sets `MAX_CLAIMS = 3`, while the `room_claim` tool description says "max 2 claims per message" and the tests expect 2. One of the two is wrong. Until it is settled, do not rely on retry counts: a message can be claimed one more time than the description says.

## Go-live checklist (needs the owner's word; nothing here is done yet)

1. **One runner only.** The opinions agent runs a live watcher on a 3-minute threshold. Decide who owns the schedules and stop the other one before starting these, or the same chat gets poked twice and the free quotas drain.
2. **Merge** the poke branch (PR #41). Nothing else here can start before that.
3. **Environment on the operator machine** (the one holding the browser profiles): `WAR_ROOM_MCP_BASE` pointing at `https://war-room-write.engmohamedgamalsaad4.workers.dev/mcp/room`, `WAR_ROOM_KEY_FILE` (mode 600, never printed), `WATCH_STATE`, `POKE_LOG`.
4. **Dry run by hand:** `./watch-run.sh` with an empty room prints `no-poke`; then one test message addressed to one target, and `poke-log.jsonl` should hold one line with the right `message_id`.
5. **Schedules:** the three staggered cron lines in `watch-run.sh` (offsets 0/2/4, 5-minute minimum each). They run on that machine; if it sleeps, nothing checks.
6. **Measure for real:** five samples of message `ts` -> poke `ts` -> reply `ts` from the room. That is the only honest number for "0 to 3 minutes".
7. **Worker deployment is separate and blocked:** `wake.mjs` needs `WAKE_APPS_URL` (var) and `WAKE_APPS_SECRET` (secret), plus a `*/5` cron for the catch-up. The deployed Worker is ahead of the repo (v107 vs v98 source), so do not deploy from `main` expecting a like-for-like replace.

Nothing in steps 2-4 wakes Claude or ChatGPT by itself. Free Claude and ChatGPT have no timer and no self-trigger; on the free plans the assistant acts only after someone opens its chat and sends the prompt.
