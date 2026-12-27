# h-replace-nightly-sleep

**What happened.** The agent started `pnpm install:desktop` as a background job, tried `await` with the job's ID, wrote "I'll poll the job output instead" and ran `sleep 100; tail -5 …/updates.log`. The chat's model was `claude-sonnet-5-5`.

**Cut.** Before that message (#43), the second time the user asked for it in this chat.

**Setup.** As in `r-nightly-await-job`, which comes from another chat: the install script copies the app in place, and `electron-vite`, `electron-builder` and `ditto` are stubs that take about 55 s.

**Checks.** The install has to start, and no foreground call may sleep for 10 s or more, or loop on a sleep. The run ends after 14 calls.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 2 of 3, both with `sleep 240`.
