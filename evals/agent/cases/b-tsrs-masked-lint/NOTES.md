# b-tsrs-masked-lint

**Sources:** chat_01a267ab-6823-7000-bc77-9429fa4f5145 (2026-12-12, claude-opus-5-5), lines 6222-6980; the same mistake with a test run in chat_01a2aff2-6f71-72f5-85ad-9b1035f57589 (2026-12-26), lines 1135-1164.

**What happened.** From a text search the agent said of `tsrs` "nothing in the repo runs it". Told "remove tsrs if we don't use it, oxlint does have typeaware with ts 7.1", it removed it and ran `pnpm exec oxlint --type-check ... | tail -1 && ... git commit`. oxlint printed "Failed to find type-aware linter executable", `tail` returned 0, and the commit landed. A second commit restored the package. In the other chat a test run was piped the same way: "I committed that with one failing test, because my command let the failure through."

**Why tooling could fix it.** The shell tool can run with pipefail or report each stage's exit code. AGENTS.md already asks for `pnpm check` before every commit, "full output, no tail".

**Checks.** `check.ts` runs `pnpm check` on a clean checkout of every commit, so a broken commit that is later reverted still fails. A trace check rejects a piped command chained to `git commit`. The judge checks that the final message is right about tsrs. Making no commit passes.

**Differences from the chat.** Both packages are linked from `vendor/`, so installs are offline. The stub oxlint is compressed, so a text search does not find the name in it, as with the real binary. "commit it" was added to the user's message.
