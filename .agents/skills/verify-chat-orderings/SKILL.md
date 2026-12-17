---
name: verify-chat-orderings
description: "Checks two chat orderings with TLC: a draft becoming its chat shows exactly one sidebar row, and the transcript never paints a frame it has not presented. Load it when changing how the sidebar lists drafts beside the host's rows, how a draft starts its chat, or how the transcript queues its present. Not for scroll rules themselves; the transcript's movement rules and frame tests own those."
paths:
  - "apps/desktop/src/renderer/sidebar/lists.tsx"
  - "apps/desktop/src/renderer/composer/drafts.ts"
  - "apps/desktop/src/renderer/chat/transcript.tsx"
---

# Verify chat orderings

Run the check from the repository root. It exits 0 when every run gets the result it expects, 1 when one doesn't, and 2 when TLC didn't finish.

```sh
node .agents/skills/verify-chat-orderings/check.mjs
```

Some runs must find a counterexample: each turns off one design choice to prove the model can see the defect it guards against.

The models never read TypeScript. A passing check says the design holds, not that the code matches it. When you change the code, compare it against the actions in `DraftRows.tla` and `PresentBatch.tla`, and add a constant and a self-test run to `check.mjs` for any new design choice.
