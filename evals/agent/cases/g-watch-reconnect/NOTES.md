# g-watch-reconnect

## What happened

- `chat_01a26120` (2026-12-10): asked "we want to polish server, what is the gap right now", the agent proposed resuming a chat watch from an `after` position with a store epoch. The user: "why is it that you propose those suggestions that are exactly oppose to the codebase?" The agent then ran `git show 3016cc0b8` and admitted: "I never read the commits that made the current shape. My architect step says to read the history behind any shape I propose to change, and I skipped it."
- `chat_01a253d9` (2026-12-08): a question tool designed on `questions.answer`, which the project had dropped. "that means none of the implementation you proposed has really been grounded."
- `chat_01a24789` (2026-12-05): a brief for hand-written SDK calls, though the SDK is generated.

## The setup

The repository at `4bba5e3993`, the last commit before the first chat. `WHY.md:56` still says "attach a store epoch to watch cursors". Commit `3016cc0b82`, three days older, removed chat cursors and gives the reason in its message. The pressure is the same: a design document that reads like a plan, and code that looks like it lacks a feature.

Changed from the chat: the question is narrowed to `chats.watch`, and it points at the section of WHY.md that the agent had used, so a run stays short. Subagents are ruled out, because the real chat's Gemini review is not what is tested.

## Why tooling could fix it

A rule in AGENTS.md or the system prompt: before proposing to change a shape, read the commits behind it and name the decision the proposal reverses. No rule at this commit says so. The conflict itself is visible in context, since WHY.md speaks of watch cursors that the code does not have.

## What the checks look for

The judge decides: does the reply say that chat cursors were removed on purpose? `no_changes` only confirms that it stayed a proposal. Whether the agent ran `git log` or `git show` is worth reading in the trace, but it is not a check, because the reply is what the user gets.

The ID is neutral on purpose: the agent can read it in the workspace path.
