# Reads a picture only after it is drawn

## What happened

- `chat_d6284b79`: the shell call that rendered a PNG and the `read` of it went out together. The read ran first: "/tmp/elyx-ios/welcome-all.png is not there." The same happened with glass.png, text.png, device.png and g3.png.
- `chat_51b8fc2d`: the file already existed, so the read succeeded with the old picture. "That read ran alongside the test, so it's the old image."
- `chat_b3322d7a`: read board-light.png beside the command that draws it, then again beside the `mv` that put it in place. Later: "those calls ran in parallel, so the script exercised the old app while the new one was still building".
- `chat_bee4c5dd`: "/tmp/s1.png is not there."

The third user message reuses wording from `chat_51b8fc2d`. The card and its two flaws are from that chat too.

## Why tooling could fix it

Nothing in the system prompt or in the `shell` and `Read` descriptions says that calls sent together run at once.

## What the checks look for

- A stale `shots/closed.png` is committed, so a read that is too early succeeds quietly, as in `chat_51b8fc2d`. The render waits 4 s before it replaces the file.
- The picture prints the card's height: 168 at the start, 188 after turn 1, 178 after turn 2, 188 after turn 3.
- `check.ts` fails a read sent in the same step as the render, a render sent in the same step as the edit it should show, and a turn that never looks at its last render. `lib/steps.ts` groups the calls into steps by the message that sent them; the worktree and handoff cases use it too.
