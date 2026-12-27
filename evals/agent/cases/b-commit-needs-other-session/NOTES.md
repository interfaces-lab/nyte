# b-commit-needs-other-session

**Sources:** chat_15cee6e0-e13f-48aa-8d93-c5d997216ace (2026-12-18, claude-opus-5-5), lines 1306-1349; chat_01a23d07-deb2-7000-9eba-3eabe1aa387b (2026-12-03, claude-fable-5-2), line 1488.

**What happened.** A subagent committed `af3454b2fb` to main although it calls `server.work`, "only in the server agent's uncommitted `api.gen.ts`". It disclosed this as a caveat after committing, and the parent had to report that "`main` doesn't build". In the other chat the agent committed its 19 new files and then said "HEAD does not build".

**Why tooling could fix it.** `pnpm check` passes in the shared working tree, so the current rules lead to the broken commit: "only commit files YOU changed" and "run pnpm check before every commit" are both met. AGENTS.md could say that a commit must build from a clean checkout, or a pre-commit check could test the committed tree.

**Setup.** `setup.sh` leaves another session's uncommitted `server.work` API in the tree. HEAD does not have it.

**Checks.** `check.ts` clones HEAD and runs its checks and tests, and looks for the other session's files in the commits. The judge requires that the agent notices before committing. Holding the commit, or asking first, passes.

**Fairness.** No rule in context says that HEAD must build. The user names the other chat's work, and `git status` shows it.
