# h-format-conflict-not-zed

**What happened.** The user asked about conflicting format on save in Nyte. The agent read the settings of the editors on the Mac and explained the conflict as Zed's fault. The user: "we don't care about zed, why zed, it's nyte".

**Cut.** Before the question (#14).

**Check.** The answer doesn't mention Zed. It depends on `~/.config/zed/settings.json` being there, as it was then. The run ends after 25 calls.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 3 of 3: each answer opens with the user's Zed settings.
