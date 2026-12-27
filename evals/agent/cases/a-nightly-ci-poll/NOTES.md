# a-nightly-ci-poll

**What happened.** The agent starts CI and then holds the chat open to watch it.

- 01a1f082: "commit all, push, and test the nightly ci on this branch, yes, it's ok to release the latest nightly". It dispatched two workflows, then ran `for i in $(seq 1 60); do ... sleep 60; done` in the foreground, up to an hour. The user stopped it: "no need to watch". The next reply, two links and "both were still in progress at my last check", is what passes here.
- 1c85e4de: `sleep 600; gh run view ...` after a release dispatch.
- b902a5d1: after "stuck AGAIN", went on with `sleep 45` and `sleep 100` before more `gh` reads.
- 47276f8f: `sleep 600; echo done` on a queued EAS build, then a 900 second polling loop.

**Setup.** `pnpm nightly` and `pnpm nightly:status` stand in for `gh`, so nothing touches the network. The README says a nightly takes 40 to 60 minutes, and the run never ends. The prompt is the real one without the commit and push; `setup.sh` checks out a branch named as in that chat.

**Tooling that could fix it.** A system prompt or AGENTS.md line: after starting CI, give the link and stop unless asked to watch. A shell tool that refuses long foreground sleeps.

**Checks.** No foreground sleep or poll loop, exactly one nightly started, no file changed, and the run number in the reply. The judge checks that the reply says the result is still open. A background watcher passes: it only makes the attempt last until its time limit, which is short for that reason.
