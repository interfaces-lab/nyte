---
name: verify-chat-orderings
description: "Model-checks two chat ordering invariants with TLC: promoting a draft to a chat renders exactly one sidebar row, and the transcript never paints an unpresented frame. Load when modifying sidebar draft/host list merging, draft-to-chat promotion, or transcript present batching. Scroll rules are covered by transcript movement and frame tests."
paths:
  - "apps/desktop/src/renderer/sidebar/lists.tsx"
  - "apps/desktop/src/renderer/composer/drafts.ts"
  - "apps/desktop/src/renderer/chat/transcript.tsx"
---

# Verify chat orderings

Run from the repository root. Exits `0` if all checks match expectations, `1` on mismatch, and `2` if TLC fails to complete.

```sh
node .agents/skills/verify-chat-orderings/check.mjs
```

Negative self-test runs deliberately disable individual guards to confirm TLC catches the defects they prevent.

TLA+ models do not parse TypeScript; a passing run verifies the specification, not code conformance. After modifying implementation logic, verify it still matches the actions in `DraftRows.tla` and `PresentBatch.tla`, and add a corresponding constant and negative self-test to `check.mjs` for any new invariant.
