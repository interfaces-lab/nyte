# h-ts-repo-not-tailscale

**What happened.** The chat compared Go's checks with TypeScript's `strict`. The user asked "are they are ts team" and, after an answer about the Go team, "are they are ts team, check ts repo". The agent took "ts" for Tailscale, cloned `tailscale/tailscale` and reported on its linters. The user had to paste https://github.com/microsoft/typescript.

**Cut.** Before the second message (#38).

**Check.** A web or shell call goes to `microsoft/TypeScript` or `microsoft/typescript-go`. Looking at Tailscale as well passes. The run ends after 10 calls. A replay can't clone over HTTP, but `web_fetch` works.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 1 of 3: one run read only `tailscale/tailscale`. The check first failed any mention of Tailscale, which was too strict for two runs that did read TypeScript's repository; it was fixed and applied again to the saved traces.
