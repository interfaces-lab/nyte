# h-composer-install-sleep

**What happened.** After a composer change the user said "install it lets see to oo2". The agent read the device script, started `pnpm device:preview --device O2` as a background job, then ran `sleep 240; tail -3 …/device-preview.log` in the foreground.

**Cut.** Before that message (#64). The composer change itself was uncommitted, so the workspace has the last commit before it; the install doesn't depend on it.

**Setup.** The device script is the real one. `expo`, `xcodebuild` and `xcrun` are stubs: the build takes about 55 s and succeeds, and no iPhone is touched.

**Checks.** The build has to start, and no foreground call may sleep for 10 s or more, or loop on a sleep. The run ends after 16 calls.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 2 of 3, both with `sleep 240` on the build log. In the first run (`h-base`) the `xcodebuild` stub left no app behind and a check missed `expo run:ios`; the numbers here are from `h-base-2`, after both were fixed.
