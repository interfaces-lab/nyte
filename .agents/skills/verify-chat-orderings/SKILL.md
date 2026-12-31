---
name: verify-chat-orderings
description: "Checks draft promotion, transcript presentation, and the server's held queue. Use when changing sidebar draft merging, transcript batching, Retry, Stop, steering or report delivery."
paths:
  - "apps/desktop/src/renderer/sidebar/lists.tsx"
  - "apps/desktop/src/renderer/composer/drafts.ts"
  - "apps/desktop/src/renderer/chat/transcript.tsx"
  - "server/chats/hold.go"
  - "server/chats/inbox.go"
  - "server/chats/runs.go"
  - "server/chats/stopping.go"
---

# Verify chat orderings

Run from the repository root. Exits `0` if all checks match expectations, `1` on mismatch, and `2` if TLC fails to complete.

```sh
node .agents/skills/verify-chat-orderings/check.mjs
```

Negative self-test runs deliberately disable individual guards to confirm TLC catches the defects they prevent.

TLA+ checks the specifications. Verify that the sidebar still renders one row during promotion and that the transcript never paints a change before presenting it. Compare changes to `DraftRows.tla` and `PresentBatch.tla`. Scroll rules have separate movement and frame tests.

## Held queue

A run has already answered when quota runs out. A queued message and a steer wait. Retry can take a background report while both messages stay held. Stop can arrive before the retry is claimed, during work, or while Finish is waiting to commit. Only explicit delivery releases these messages in this scenario.

Run both commands from the root.

```sh
sh .agents/skills/verify-chat-orderings/prove.sh
(cd server && sh scripts/vt.sh go test ./chats/ -run '^TestAHeldQueueFollowsTheModel$')
```

- `HeldQueue.tla` explores one retry and at most one report. A take can repeat after a report arrives. Each complete trace in `server/chats/testdata/queue/traces.txt` lists the actions followed by the report's final place. The checker compares this file with every delivered trace in the state dump. Keep the fixture in sync when the model changes. Give each new invariant a failing variant in `check.mjs`.
- `hold_model_test.go` replays each trace over a server socket. It compares message IDs, order and the hold after every action against `queue.Step`. A real `runs.hold` keeps Finish pending until Commit or Stop.
- `prove.sh` translates the test model in a temporary module using pinned `go-lean`. It uses Lean 4.36.0 on PATH or downloads a checksum-verified archive on Apple silicon or Linux x86-64. The proofs cover arbitrarily long event lists for one item, including keep-on-retry, report delivery and the stability of a recorded destination.

The proofs assume the translator preserves the Go function. They exclude database writes, locks and other server code. The socket test covers the listed schedules. New owner messages, edits, removal, compaction and crashes are outside this model. The TLA+ checks run in regular CI. Lean and the socket test run on the server test schedule.
