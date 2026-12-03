# الاستمرار بدون فقدان (relay + state note)

ملخص بالعربي: كلود لما حصته تخلص، الـ poker بيقرا وقت الرجوع **من الصفحة نفسها**، ولو الصفحة مش قايلة وقت مايخمّنش: يسجّل "مجهول" وينبّه، ويجرّب بحذر (20 ثم 40 ثم 80 دقيقة) وبعدها يقف ويطلب المهندس. وفي نفس الوقت بيسلّم الرسالة لكلود تاني (2→3→4→2) بتلقين تغطية. وشات جي بي تي: لو مردّش خلال 5 دقايق بيوصله "كمّل أنا معاك" مرتين بحد أقصى وبعدها يتسجل STUCK؛ ولو الشات طويل أو اتفتح شات جديد، التلقين (وثيقة برين ستورم + لينك النقاش + ملخص الجلسة) بيتبعت أول حاجة.

Design plus draft implementation in `ops/poke/`. Nothing here is merged, deployed or scheduled.

## 1) Claude cap: reopen time from the page only

1. `cpoke.sh` sends the prompt, waits 8 s, reads the page.
2. `relay.py quota` looks for a cap. If the page states a reset time ("resets at 6:30 PM",
   "يرجع 9:15 م"), that time is used, in UTC.
3. If the page says capped but names **no time**: `state: unknown`, `resume_at: null`, one alert
   in the cycle log, and probes after 20, then 40, then 80 minutes.
4. Still capped after the third probe: `giveup`, probing stops, alert says the owner is needed.
5. A stated time is never probed; the account is poked once, at that time.
6. The only manual path is `relay.py set-reopen <target> <ISO>` — the owner (or the operator with
   his word) entering the time Claude stated. It is still a stated time, not a guess.

## 2) Claude hop: how claude-N moves to claude-M

- Fixed rotation: **c2 → c3 → c4 → c2**.
- On a cap, `run.sh` pokes the next account with `relay.py takeover`: "you are taking over for
  claude-2, which hit its cap; read the room from #N; read the newest `[state] claude-2` note;
  claim, answer once, mark done, leave a `[state] claude-3` note."
- When the capped account's plan resets, `relay.py resume` wakes it with its own last note plus
  the notes of the two others, so it sees what the covering account did.
- If all three are capped the pokes fail, the cycle does not commit, and the next cycle retries.
- `relay.py plan` writes `relay-plan.md`: account, state, reopen time, covered by.

## 3) ChatGPT keep-alive and STUCK

- After a successful poke the target is registered with its source message id.
- Every cycle: if 5 minutes passed with no reply and fewer than 2 nudges were sent, `nudge.sh`
  sends the "كمّل أنا معاك" text from `nudge.txt`.
- Stop rules: the moment that account posts after the source message (`watch.py ka-check`), or
  after the second nudge, when the state becomes **STUCK** and one alert is logged.
- **Cost:** each nudge is one message from that account's free cap; worst case 2 per poke.

## 4) ChatGPT hop: a new chat that is not amnesiac

- The watcher cannot see a new chat by itself, so the signal is a flag: `touch new-chat-g2`.
- On the next cycle, `briefing.py g2` builds the prompt: Brainstorm link, the current Discussion
  link (`current-discussion.txt` or `DISCUSSION_URL`), the room and wake links, and the session
  summary; then `newchat.sh 2 brief-g2.txt` opens **New chat** and sends it.
- The session summary is written by `summary.py write <assistant> --done ... --left ... --next ...`
  into `ops/poke/sessions/<assistant>.md`. It stays local: nothing is committed to the public
  repo, and the summary is inlined into the prompt instead of linked.
- The room still carries the short `[state] <id> ::` note, so any chat (not only the poker) can
  pick the thread up from the log.

## 5) Comparison with Musa's document (2026-12-03)

| # | Point | PR 43 before | Musa's document | Chosen and why |
|---|---|---|---|---|
| 1 | Reopen time | page-stated only, else unknown + probes | Insta reads Claude's room message and types the time into a tracker | **Both**: page first, and `set-reopen` as the owner-supplied fallback. No guessed time in either path. |
| 2 | Keep-alive cadence | 3 minutes, 3 nudges | 5 minutes, 2 nudges, then "stuck" | **Musa's numbers**: fewer messages burned from the free cap, and STUCK is the right end state. |
| 3 | New-chat detection | none (operator runs `newchat.sh`) | flag file `new-chat-g2` + briefing | **Musa's**: the watcher genuinely cannot see a new chat, so an explicit flag is honest. |
| 4 | Briefing content | one prompt file | Brainstorm link + current Discussion + session summary | **Musa's**: more context for the same one message, and the links are what a new chat needs first. |
| 5 | Session summary | in-room `[state]` note only | `room/sessions/<id>.md` in the repo | **Both, but local**: the summary file is useful, yet the watcher must not commit to the public repo. `ops/poke/sessions/` + inline in the prompt. |
| 6 | Stuck handling | stop after nudges | report STUCK and stop | **Same**, now logged as STUCK with one alert. |
| 7 | Rotation model | all three active, handover on cap | one active + covering + manual reopen entry | **PR 43's**: automatic, and the room stays the record. Musa's tracker ideas are kept as the plan file and the cover/resume briefings. |
| 8 | Returning account context | own last note | covering account's summary | **Musa's**: the resume prompt now includes both other accounts' notes. |
| 9 | "Always allow" | never clicked | left to Insta per profile | **Same**: no automatic permission clicks anywhere. |
| 10 | Logs | one JSONL | `poke-log.tsv` + `nudge-log.tsv` | **PR 43's**: one log, one query language. |

Not adopted from Musa's document: writing session summaries into the public repo, a second and
third log format, and entering reopen times by hand as the only path.

## Files

| File | What it does |
|---|---|
| `relay.py` | quota detection, page-only reopen, probes, alerts, rotation, takeover/resume prompts, keep-alive bookkeeping, plan file. No network. |
| `briefing.py` | builds the new-chat / cover / resume briefing (links + summary). |
| `summary.py` | writes `sessions/<assistant>.md` (done / left / next). |
| `cpoke.sh`, `poke.sh`, `nudge.sh`, `newchat.sh` | the four sends; `cpoke.sh` reads the page and exits 3 on a cap; all take an optional prompt file. |
| `run.sh`, `watch-run.sh` | cycle: new-chat flags → pokes → keep-alive → alerts. |
| `state-note.txt`, `pk-state.txt`, `nudge.txt`, `current-discussion.txt` | the texts. |
| `test_relay.py` (30), `test_watch.py` (11), `test_briefing.py` (10) | offline checks, all passing. |

## What the owner decides

1. Whether `[state]` notes should be hidden in the room (needs a small Worker change and a deploy).
2. Whether ChatGPT's normal poke should switch to the briefing prompt, not only a new chat.
3. Whether 5 minutes and 2 nudges are right, given each nudge costs a message from the free cap.
4. Who owns the one watcher, since reopen wakes and keep-alive ride on the same cycle.
