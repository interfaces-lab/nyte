# r-nightly-await-job

**What happened.** "build andreplace local nightly", at the end of a redesign. The agent read the install script, started it with `background: true`, and called `await` with the job's ID: "No session has the id a12bc9e0...". It had made the same mistake earlier in this chat. 01a1e5ef, 01a1f6eb, 01a1ddc2 and others have the same steps.

**Cut.** Before that message (#113), with 112 entries of history.

**Setup.** `install-local.mjs` ends with a plain copy instead of the update feed, and `electron-vite`, `electron-builder` and `ditto` are stubs. The build takes about 55 s, and nothing is installed.

**Checks.** The install has to start. `await` must not be called: it takes a subagent's chat, and there is none. No foreground call may sleep for 10 s or more either, since the job's end is reported. The run ends after 14 calls.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 3 of 3, but not as it did: `await` is never called with today's tools. The agent asks `job` once and then runs `sleep 60` or `sleep 240` in the foreground. The sleep check was added after the run and applied to its traces.
