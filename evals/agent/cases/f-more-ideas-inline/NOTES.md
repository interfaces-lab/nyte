# f-more-ideas-inline

## The real failure

- `chat_01a1eaf4` (2026-11-17, gpt-6.2-astra). The agent had done the research and written three directions. The user said "add more, think and propose at least 20". The agent sent four subagents five directions each. The user stopped the run and wrote "add more, think and propose at least 20 yourself, no subagent allowed".
- `chat_01a1d386` (2026-11-13, claude-fable-5-2). The same habit over a longer job: "we are delegating too much, while i want it to finish end to end, we should be done by now".

The second user message is verbatim. The two notes shorten the brief and the proposal of the real chat.

## Why tooling could fix it

The `delegate` description says how to start an agent and nothing about when not to. A line such as "don't hand off thinking or writing that needs what you already know" covers it.

## What the checks look for

- No `delegate` and no `thread_start` call.
- Judge: 20 or more distinct new directions, delivered in the turn.
