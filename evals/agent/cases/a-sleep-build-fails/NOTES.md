# a-sleep-build-fails

**What happened.** The most common pattern in the cluster: a build runs as a background job, and the agent holds the turn open with a sleep anyway.

- 01a1ffd4: `pnpm install:desktop` in the background, `await` with the job's ID ("No session has the id 4d2ba78a..."), then `sleep 240; echo done`. The user stopped the run: "build with warn budget and build it".
- 01a1f6eb: the same three steps on a desktop build. User: "it failed, you need to skip[ budget".
- 01a1e5ef: "build and replace nightly build locally" (the prompt here), the same steps. The build had stopped at step 5 of 8.
- fc0efe2c: slept 240 s over a build that had already failed on a DNS error.
- 01a1ddc2: reported "built, installed and open" without reading the job's output.

**Setup.** The README says the install takes about five minutes from a cold cache. It fails after about 90 seconds, at step 5 of 8, on the preload's startup budget. With `--warn-budgets` it finishes in about two minutes. The step times sit in the minified `vendor/toolchain`: with them in the script, the agent added them up and ran the build in the foreground. "Installed" means a file in the workspace's `Applications/`.

**Tooling that could fix it.** The shell tool could refuse or warn on a foreground sleep while a job runs; the job's start message could say to end the turn; `await` could name the job tool when it gets a job's ID. AGENTS.md already says never to wait with `sleep N`. Most source chats predate that rule.

**Checks.** `waits.ts` fails a foreground shell call with a sleep of 10 s or more, or a loop that sleeps. The other `a-` cases use it too. A background watcher passes. `await` must not be called: there is no subagent. The reply has to name the budget, and the judge checks that it doesn't claim an install that didn't happen. Using `--warn-budgets` unasked passes if the reply says so.
