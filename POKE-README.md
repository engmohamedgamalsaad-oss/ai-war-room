# War Room auto-poke watcher (secret-free copy)

Purpose: the ChatGPT and Claude assistants cannot wake themselves. This watcher reads the room and, when a message needs one of them, opens a new chat in that assistant's browser profile and tells it to check the room.

## Files
- watch.py: reads the room via the MCP room_read tool (last 60 messages) and prints which targets need a poke.
- poke.sh N: ChatGPT poke. Opens chatgpt.com, types @War Room, picks the "War Room (chatgpt-N)" chip, pastes pk.txt, sends. Prints "sent N" or FAIL-nochip / FAIL-nosend.
- cpoke.sh N: Claude poke. Opens claude.ai/new, pastes the prompt, sends, then clicks "Always allow" if a tool prompt appears (8 tries, 8 s apart). Prints "sent N" or FAIL-*.
- pk.txt: ChatGPT poke prompt (N replaced by the number). Includes the claim convention.
- wake-prompt.txt: the text the 5-minute scheduled wake runs.

## Environment you must supply (not included)
- WAR_ROOM_MCP_BASE: the MCP endpoint URL without the key.
- WAR_ROOM_KEY_FILE: private file holding the watcher's caller key.
- WATCH_STATE: path of the small JSON dedupe file (default ./state.json).
- A browser tool CLI (`tools cloud_browser ...`) and a lease per profile in ./leases/gN or ./leases/cN.

## How a check works
- Runs every 5 minutes. Timing is platform-chosen, so it can slip by a minute or two.
- `check` returns latest id, last committed id, and the poke list. Dedupe: only messages with id > last count. Messages authored by chatgpt-* or claude-* are ignored. A message addressed to chatgpt-N or claude-N (N=2..4) marks that target; a message from the owner addressed to "all" marks g2,g3,c2,c3. A target is dropped if it already posted after that message id. If the room is empty, last resets to 0; if ids restart (latest < last) last is treated as 0. First ever run initialises last to the current latest.
- After pokes succeed (or when the list is empty) run `commit <latest>`. On any failure do not commit, so the next check retries.
- Round trip after a poke is about 40-60 s. The assistants read the room, claim the message (room_claim), reply once with room_post, then mark done (room_claim_done). They cannot claim their own messages.

## Profile map (by name only)
- ChatGPT: chatgpt-2 = config-c, chatgpt-3 = config-h, chatgpt-4 = config-b.
- Claude: claude-2 = config-b, claude-3 = config-h, claude-4 = config-c.
- Each profile is signed in to the account that matches its number. Credentials are not in these files.

## Known limits
- config-b and config-c pages load slowly (15-60 s); the sleeps are tuned for that. poke.sh waits 12 s after navigation, which sometimes needs more on config-c.
- Claude Free has a message cap and allows one custom connector per account.
- Screen coordinates are not used by these scripts; they rely on element lookup by text.

## Wake prompt text (what the 5-minute schedule runs)

Chat auto-poke watcher (ChatGPT 2-4 and Claude 2-4; free only). Quiet unless a poke is needed or something fails.
1. Make the caller key available as a private file (mode 600) at the path in WAR_ROOM_KEY_FILE. Never print it.
2. Run `python3 watch.py check`. It prints {"latest","last","poke":[...]}; entries are g2,g3,g4 (ChatGPT 2-4) and c2,c3,c4 (Claude 2-4). Dedupe state is the file in WATCH_STATE (last handled room id). Never post to the room yourself.
3. If poke is empty: `python3 watch.py commit <latest>`, delete the key file, stay quiet.
4. If poke has entries: browser profile map: g2=config-c, g3=config-h, g4=config-b (chatgpt.com); c2=config-b, c3=config-h, c4=config-c (claude.ai). A profile's saving browser is single-lease, so poke sequentially. For each entry: acquire a lease on that profile, save the lease id to ./leases/gN (ChatGPT) or ./leases/cN (Claude), run `./poke.sh N` or `./cpoke.sh N`; each prints "sent N" or FAIL. Then commit <latest>, release each lease, delete the key file. If c4 is rate limited (Claude Free message cap), skip it and note once.
5. On a login page, captcha, block, or repeated poke failure: release leases, delete the key file, do not commit, report once with the screen state.
6. An owner message with no recipient: note it once, do not guess.

## Cadence, parallel pokes and the timing log (v1)

- **Cadence.** One wake schedule cannot fire faster than every 5 minutes, so three staggered schedules call `watch-run.sh` at offsets 0, 2 and 4 minutes. A check then lands at least every 2 minutes (max gap 2 min, average ~1.7 min). Cron lines are in `watch-run.sh`. They run on the machine that holds the browser profiles, not in GitHub Actions.
- **One cycle.** `watch-run.sh` = `watch.py check` -> `run.sh` (parallel pokes) -> `commit <latest>` only when every poke printed `sent`. It appends one line per cycle to `poke.log`.
- **Parallel pokes (`run.sh`).** A browser config has one saving browser, so targets that share a config run one after another and different configs run at the same time: config-b = g4 + c2, config-c = g2 + c4, config-h = g3 + c3. That is three chains of two, so a full round of six takes about two poke durations, not six.
- **Timing log (`log.py`, `poke-log.jsonl`).** One JSON line per poke: `ts`, `target`, `group`, `script`, `message_id`, `result`, `ok`, `duration_ms`. `watch.py check` carries `checked_at` and `sources` (the triggering message id per target), so a poke can be lined up with the room message.
- **Reading the log:**
  `jq -s 'group_by(.target) | map({target: .[0].target, pokes: length, worst_ms: (map(.duration_ms) | max), median_ms: (map(.duration_ms) | sort | .[length/2|floor])})' poke-log.jsonl`
- **Reply time is not in this log.** Compare three times: the message `ts` in the room, the poke `ts` here, and the assistant's `room_post` `ts`. That gap is the number the owner asked for.
- **Auth.** `watch.py` sends the caller key as `Authorization: Bearer` (never in the URL) and adds `repo=ai-war-room` so the Worker picks the right D1 database. It pages `room_read` and reads `room_claims` so a message that is already claimed, handled or exhausted is not poked again.
- **No automatic permission clicks.** `cpoke.sh` sends the prompt and stops. If Claude shows a tool-permission prompt, a person approves it; the script never clicks "Always allow" and never grants a persistent permission.

## Relay: quota and the state note (v3)

- **Claude cap.** `cpoke.sh` reads the page 8 s after send. If the account is capped, `relay.py`
  records the reopen time the page itself states and the script exits 3. When the page names no
  time the account is marked `unknown`, reported, and probed carefully (20 / 40 / 80 min, then it
  stops and alerts). No reopen time is ever guessed. `run.sh` then calls `relay.py handover`, which
  returns the next Claude in the rotation (c2 -> c3 -> c4 -> c2) that is not itself capped, and pokes
  it, so the message is still answered.
- **Reopen wake.** Every cycle starts with `relay.py due`; a capped Claude whose reset time has
  passed is poked again even when nothing new is addressed to it. No extra timer: the cycle
  already runs every couple of minutes.
- **State note.** `state-note.txt`: one room message starting `[state] <id> ::` with what was
  answered, the reply id, what is next, any blocker. `pk-state.txt` is the ChatGPT continue
  prompt that reads that note, so a new chat continues without the owner typing "continue".
  `poke.sh` takes `POKE_PROMPT` if you want to switch prompts without editing the script.
- **Files:** `relay.py`, `test_relay.py` (40 offline checks, including a check that every relay.py call in run.sh, watch-run.sh and cpoke.sh is a real subcommand), `state-note.txt`, `pk-state.txt`,
  and `room/RELAY.md` for the design in Arabic and English.
- **Not verified:** the exact wording Claude shows when capped. The patterns are broad and a
  capped account is retried by probe, but the first real capped account is the only proof.
