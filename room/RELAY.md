# الاستمرار بدون فقدان (relay + state note)

ملخص بالعربي: كلود المجاني لما حصته تخلص، الـ poker بيلاحظ رسالة الحد، بيسجل وقت الرجوع، ويسلّم الرسالة لكلود تاني (2/3/4) يكمل من سجل الغرفة، ولما الحصة ترجع بيدق كلود الأصلي تاني. وشات جي بي تي الجديد مبقاش ينسى: كل مساعد بيسيب رسالة قصيرة تبدأ بـ `[state]` فيها آخر اللي عمله واللي بعده، والشات الجديد بيقراها ويكمّل من غير ما المهندس يكتب "كمّل".

Design only, draft implementation in `ops/poke/`. Nothing here is merged, deployed or scheduled.

## A) Claude quota relay

What happens, step by step:

1. The cycle runs `cpoke.sh c2`. The prompt goes out as usual.
2. Eight seconds after send, `cpoke.sh` reads the page. `relay.py quota` looks for a cap
   ("reached your message limit", "limit reached", "resets at …", Arabic "وصلت إلى الحد").
3. If the page is normal, nothing changes: `sent 2`.
4. If the page shows a cap:
   - `relay.py` records `{"c2": {"detected_at", "resume_at"}}` in `relay-state.json`.
     `resume_at` comes from the page's own time when it names one, otherwise detected time + 3.5 h.
   - `cpoke.sh` exits 3.
   - `run.sh` then pokes the next Claude in the rotation (c2 -> c3 -> c4 -> c2) with the same
     prompt. The message gets answered by whichever account still has quota.
5. Every later cycle starts with `relay.py due`. When `resume_at` has passed, c2 is added to
   the poke list even though nothing new is addressed to it, so it wakes up, reads the room
   log and picks the work up again. On success the record is cleared (`relay.py done`).

Why this needs no new schedule: the 2-minute cycle already runs every few minutes, so a
"wake at 21:40" is just the first cycle after 21:40. One less timer to own.

Limits, stated plainly:
- The exact cap wording is not in the repository. The patterns are broad, and the fallback is
  time-based, but the first real capped account is the only proof. Until then, treat detection
  as best effort.
- If all three Claude accounts are capped, the handover pokes fail and nothing is committed, so
  the next cycle retries. That is the intended behaviour: no silent loss.
- The handover poke runs inside the same config chain. If the next Claude sits on a config that
  is busy with another poke, that poke fails and the cycle retries later.

## B) ChatGPT new-chat amnesia

The chat forgets; the room does not. So the room carries the bookmark:

- `ops/poke/state-note.txt`: the convention. One message starting `[state] <id> ::` with what
  was answered, the reply id, what is next, and any blocker. Under 300 characters.
- `ops/poke/pk-state.txt`: the continue prompt. It tells the new chat to read the room, find the
  newest `[state]` note for its own id, continue from the ids named there, then write its own
  note when it finishes.
- The owner types nothing: the poker sends the prompt, the prompt carries "continue", and the
  note says from where.

Switching `poke.sh` to `pk-state.txt` is a one-line change (`POKE_PROMPT` env, see below). It is
not switched here because it changes what the live watcher sends.

## Files

| File | What it does |
|---|---|
| `ops/poke/relay.py` | quota detection, reopen times, rotation, `due`, `done`, note text. No network. |
| `ops/poke/cpoke.sh` | reads the page after send; on a cap prints `QUOTA n <resume>` and exits 3. |
| `ops/poke/run.sh` | adds due resumes to the poke list; on exit 3 hands over to the next Claude. |
| `ops/poke/state-note.txt` | the `[state]` convention in full. |
| `ops/poke/pk-state.txt` | the ChatGPT continue prompt. |
| `ops/poke/test_relay.py` | 16 offline checks: detection (English + Arabic), rotation, due, done, note shape. |

## What the owner decides

1. Whether a `[state]` note should be hidden in the room. Today it would be visible; hiding it
   needs a small Worker change and a deploy.
2. Whether ChatGPT's poke should switch to the continue prompt (`pk-state.txt`).
3. Whether 3.5 hours is the right default when the page does not name a reset time.
4. Who owns the one watcher, since the reopen wake rides on the same cycle.
