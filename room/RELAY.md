# الاستمرار بدون فقدان (relay + state note)

ملخص بالعربي: كلود المجاني لما حصته تخلص، الـ poker بيقرا وقت الرجوع **من الصفحة نفسها**، ولو الصفحة مش قايلة وقت مايخمّنش: يسجّل "مجهول" وينبّه، ويجرّب بحذر (20 ثم 40 ثم 80 دقيقة) وبعدها يقف ويطلب المهندس. وفي نفس الوقت بيسلّم الرسالة لكلود تاني (2→3→4→2) يكمل من سجل الغرفة. وشات جي بي تي: لو لسه شغال بيوصله "كمّل أنا معاك" كل شوية بحد أقصى، ولو الشات طويل أو طلب شات جديد الـ poker يفتح شات جديد ويبعتله ملاحظة الحالة `[state]`، فيكمّل من غير ما المهندس يكتب "كمّل".

Design plus draft implementation in `ops/poke/`. Nothing here is merged, deployed or scheduled.

## 1) Claude cap: reopen time from the page only, no default

1. `cpoke.sh` sends the prompt, waits 8 s, reads the page.
2. `relay.py quota` looks for a cap. If the page states a reset time ("resets at 6:30 PM",
   "يرجع 9:15 م"), that time is used as-is, in UTC.
3. If the page says it is capped but names **no time**:
   - the record is `{"state": "unknown", "resume_at": null}`, nothing is guessed;
   - an alert is written once to the cycle log ("hit its cap but the page named no reset time");
   - the account is probed after 20 minutes, then 40, then 80 (three probes maximum).
4. If the third probe is still capped, the record becomes `giveup`, probing stops, and an alert
   says the owner is needed. It is never poked again on a guess.
5. A known reset time is not probed: the account is poked once, at that time.

## 2) Claude hop: how claude-N moves to claude-M

- Rotation is fixed and closed: **c2 → c3 → c4 → c2**.
- The moment c2 is capped, `run.sh` pokes the next one with the takeover prompt from
  `relay.py takeover`, which tells the next account exactly four things:
  1. "You are taking over for claude-2, which hit its free message cap."
  2. Read the room from the source message id (and everything after it).
  3. Read the newest `[state] claude-2` note to see what was already answered.
  4. Claim the message, answer once, mark the claim done, and leave a `[state] claude-3` note.
- So the next one knows it is taking over from the prompt, and what to read from the note plus
  the room log. Nothing is copied between accounts by hand.
- If the next one is also capped, the hop continues to the third, then back to the first. If all
  three are capped the pokes fail, the cycle does not commit, and the next cycle retries.
- The capped account's own record is cleared (`relay.py done`) as soon as a poke to it succeeds.

## 3) ChatGPT keep-alive: "continue, I'm with you"

- After a successful ChatGPT poke, `run.sh` records `{target, src_id}` (`relay.py ka-add`).
- Every cycle, `relay.py ka-due` lists ChatGPT targets whose last send was 3 minutes ago or
  more and that have had fewer than 3 nudges. `watch-run.sh` sends `nudge.sh N` to each.
- It stops by itself: `watch.py ka-check <src_id>` reads the room and, once that chatgpt has
  posted after the source message, `relay.py ka-done` clears the record. No nudge is sent after
  it answered, and never more than 3 per poke.
- **Cost, stated plainly:** each nudge is one message from that account's free cap. Worst case
  is 3 extra messages per poke. At a busy hour of ten pokes that is up to 30 extra messages,
  which is exactly the cap pressure we are trying to avoid, so the numbers are deliberately
  small: 3-minute cadence, 3 nudges, hard stop on the first reply.

## 4) ChatGPT hop: a new chat that is not amnesiac

- When the chat is long or ChatGPT asks for a new chat, the poker runs `newchat.sh N`:
  it opens chatgpt.com in the same account, clicks **New chat**, and sends `pk-state.txt`.
- `pk-state.txt` tells the new chat: read the room, find the newest `[state] chatgpt-N` note,
  continue from the ids it names, answer once, then write its own note.
- The state note itself (`state-note.txt`) is one room message starting `[state] <id> ::` with
  what was answered, the reply id, what is next, any blocker, under 300 characters.
- Detection of "the chat is getting long" is not wired: the page wording is not in the repo.
  For now `newchat.sh` is run by the operator (or by the owner asking). Wiring it needs the real
  page text, the same way the quota wording does.

## Files

| File | What it does |
|---|---|
| `ops/poke/relay.py` | quota detection, page-time-only reopen, probes, alerts, rotation, takeover prompt, keep-alive bookkeeping, note text. No network. |
| `ops/poke/cpoke.sh` | reads the page after send; on a cap prints `QUOTA n <resume|->` and exits 3; uses the takeover prompt when `CPOKE_TAKEOVER_FROM` is set. |
| `ops/poke/run.sh` | adds due resumes/probes to the poke list; on exit 3 hands over to the next Claude; registers ChatGPT for keep-alive; clears records on success. |
| `ops/poke/watch-run.sh` | one cycle: pokes, then the keep-alive pass, then the alerts. |
| `ops/poke/nudge.sh` | the "continue, I'm with you" nudge to a working ChatGPT. |
| `ops/poke/newchat.sh` | opens a new ChatGPT chat and sends the state-note prompt. |
| `ops/poke/state-note.txt`, `pk-state.txt` | the `[state]` convention and the continue prompt. |
| `ops/poke/test_relay.py` | 30 offline checks: detection (both languages), no-guess behaviour, probes and give-up, rotation, takeover prompt, keep-alive cadence and cap, note shape. |

## What the owner decides

1. Whether `[state]` notes should be hidden in the room. Today they would be visible; hiding
   them needs a small Worker change and a deploy.
2. Whether ChatGPT's poke should switch to the continue prompt (`pk-state.txt`).
3. Whether 3 minutes and 3 nudges are the right keep-alive numbers, given each nudge costs a
   message from the free cap.
4. Who owns the one watcher, since reopen wakes and keep-alive ride on the same cycle.
