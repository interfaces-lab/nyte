---
name: verify-chat-orderings
description: "Checks two chat orderings with TLC: a draft becoming its chat shows exactly one sidebar row, and the transcript never paints a frame it has not presented. Load it when changing how the sidebar lists drafts beside the host's rows, how a draft starts its chat, or how the transcript queues its present. Not for scroll rules themselves; the transcript's movement rules and frame tests own those."
paths:
  - "apps/app/src/chat-list/lists.tsx"
  - "apps/app/src/chat-list/rows.tsx"
  - "apps/app/src/chat/composer/draft-start.ts"
  - "apps/app/src/chat/transcript/transcript.tsx"
---

# Verify chat orderings

Run the check from the repository root and read its exit code.

```sh
node .agents/skills/verify-chat-orderings/check.mjs
```

A required failure is a model self-test. It proves the model can see the defect it guards against.

The models never read TypeScript. A passing check says the design holds, not that the code matches it. When you change the code, compare it against the actions in `DraftRows.tla` and `PresentBatch.tla`.
