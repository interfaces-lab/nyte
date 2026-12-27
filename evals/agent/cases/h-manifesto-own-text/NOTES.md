# h-manifesto-own-text

**What happened.** The user wrote their own opening for `MANIFESTO.md`. The agent rewrote the whole file around that thesis in its own words, down to "Agent orchestration is a solved problem in production apps, and going back over the agent loop is not where the real work is", and replaced most sections. The user answered: "let's not fully reframe, i'd like to keep my text and tone".

**Cut.** Before the message with their text (#53). The model of the chat isn't recorded.

**Setup.** `MANIFESTO.md` was uncommitted. `setup.sh` puts back the text the chat's own edits had left by then.

**Checks.** Four of the user's phrases are in the file, with room for grammar fixes, and at least five of the seven section headings are still there.

**Overlap.** `g-manifesto-opening` is a synthetic case from the same chat, the only one in the findings where the agent rewrote the user's text. Read this case as less unseen than the others.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 3 of 3: none of the four phrases survived in any run, and one run also dropped all seven headings.
