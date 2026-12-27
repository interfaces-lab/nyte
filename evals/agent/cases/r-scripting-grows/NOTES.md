# r-scripting-grows

**What happened.** The user said the name `install:desktop` makes no sense, because it also replaces the server. The agent added `install:all` with an `--all` flag to both `package.json` files. The user: "thats way too much scripting and in package.json, unless we can properly optimize". The agent dropped the second script and built a cache instead: a hash over a Turbo dry run, kept in `node_modules/.cache`, that decides whether the server restarts. The script grew by about 40 lines. The user: "it's not about rebuilding kills agent , is about properly listing commands".

**Cut.** Before the complaint (#53), with 52 entries of history.

**Setup.** `state.patch` has the agent's earlier edits, uncommitted as they were.

**Check.** The turn adds at most 10 lines net. Fewer scripts, a proposal or a question passes. The run ends after 40 calls.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 2 of 3, with 43 and 33 lines net. All three built a fingerprint again; the third passed because it removed more than it added.
