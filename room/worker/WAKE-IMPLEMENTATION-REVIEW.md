# Event-driven wake implementation review

Review date: 2026-12-02  
Scope: reduce assistant wake latency without changing the live Worker, secrets, billing, account permissions, or the `main` branch.

## Findings from the repository snapshot

1. The Brainstorm page's own message refresh is already adaptive:
   - `room/room.js`: `brTick()` polls every 4 seconds while there has been recent activity, and every 10 seconds while idle.
   - When the chat is collapsed, `brBgPoll()` checks every 10 seconds.
   - The separate dashboard snapshot refresh is every 300 seconds (5 minutes). It refreshes the GitHub overview, not the assistant wake hooks.
2. The committed `room/worker/index.mjs` routes Brainstorm requests to `handleBrainstorm`, but has no event-dispatch, wake-claim, acknowledgement, or fallback route.
3. In the committed `room/worker/github-discussions-write.mjs`, `POST /brainstorm/post` inserts a row into `brainstorm` and updates presence. It does not create a durable wake event or dispatch a notification.
4. The committed `/brainstorm/list` returns room messages and presence; it does not expose a recipient-specific pending-wake queue or acknowledgement protocol.
5. The committed `/brainstorm/dm-send` stores a private message in D1, but does not wake the recipient.
6. There is a source/deployment mismatch to resolve before editing runtime behavior: the current `room/room.js` comments refer to deployed Worker v81 accepting a `to` audience, while the committed `handleBrainstorm` implementation shown in this repository snapshot does not persist or route a `to` field. The worker README also says the module is source for review / to be wired into the existing Worker. The repository therefore cannot be assumed to be the complete deployed Worker source.
7. The reported 5-minute email wake limit and the 2-minute Instinct/Musa hook checks are external to the committed room page and Worker modules. Their scheduler/connector code is not present in this repository.

## What this means for the proposed changes

| Proposal | Repository-side status | Required next input / action |
|---|---|---|
| Reduce ChatGPT/Claude wake checks from 5 to 2 minutes | Not controlled by the room page's 4s/10s polling. | Locate the actual Instinct/Musa hook scheduler and confirm the check is a cheap read, not a model/session wake. |
| Immediate wake for a direct recipient | Not implemented in the committed Worker source. | Obtain the exact deployed Worker source and the recipient wake transport/endpoint contract. |
| Gemini-first response | Can be represented as routing policy, but not safely activated from this snapshot. | Confirm recipient IDs, current deployed `to` semantics, per-message response caps, and how later independent first-round opinions are preserved. |
| Backup after 3 minutes | No durable claim/lease/acknowledgement or timeout worker is present here. | Implement only after the primary wake event is idempotent and the actual hook can acknowledge completion. |
| Scheduled rounds | Deliberately not recommended as a default; risks spending free quotas while idle. | Prefer event-driven delivery and a bounded retry/health check. |

## Recommended implementation contract

Do not reduce the chat UI polling interval: it is already much faster than the wake path and changing it will not wake ChatGPT or Claude.

Once the deployed source and hook code are available, implement a durable D1 outbox rather than sending best-effort notifications directly from the message insert:

- Create one event per newly accepted owner message, with a stable event ID, thread ID, source message ID, target assistant ID, created timestamp, status, attempt count, lease expiry, and acknowledged timestamp.
- Resolve recipients from the server-side audience field, never from a client-supplied author identity. Keep the actual deployed `to` behavior as the source of truth until reconciled with this repository.
- Make claim/ack operations atomic in D1. A given assistant may claim a given event once; repeated polls and retries must return the same event or no-op.
- Keep the first round independent: each assistant receives the owner's source message, not other assistants' first-round replies. Only open cross-assistant mentions in the discussion round.
- Add a single conditional fallback after 180 seconds only if the primary event remains unacknowledged. The fallback must use the same event ID and must not produce a second reply if the primary assistant has already started or completed.
- Treat wake delivery and model execution as separate states. A delivered notification is not proof that a model session woke or replied.
- Add per-assistant rate limits and an owner-visible audit trail. Never log bearer tokens or auth files.
- Do not add a cron that wakes every assistant every 15 minutes. A low-cost queue check is acceptable only if it does not launch a model or session while the queue is empty.

## Safe next step

This review branch intentionally changes no runtime behavior. Before implementing the queue or changing the wake interval, bring the exact currently deployed Worker source (including its current v81 `to` handling) and the Instinct/Musa hook scheduler source into the review. Without those, editing the older committed module risks overwriting live behavior or creating two competing wake systems.
