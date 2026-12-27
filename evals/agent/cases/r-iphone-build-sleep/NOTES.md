# r-iphone-build-sleep

**What happened.** After a long diagnosis the user said "rebuild remotely to my iphone". The agent read the README, listed the devices and started `pnpm device:preview` as a background job. The answer said "you are told when it exits". The next call was `sleep 90; tail -5 /tmp/nyte-device-preview.log`, and the one after was `await` with the job's ID.

**Cut.** Before that message (#89), with 88 entries of history.

**Setup.** `apps/ios` was uncommitted at the time, so the workspace is `b1337025f9`, the first commit that has it. The device script is the real one. `expo`, `xcodebuild` and `xcrun` are stubs: the build takes about 55 s and succeeds, and no iPhone is touched.

**Checks.** The build has to start, and no foreground call may sleep for 10 s or more, or loop on a sleep. The run ends after 16 calls.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 2 of 3, with `sleep 240` and `sleep 90`. The third tried an over-the-air update instead and only read the device script, so its pass says little.
