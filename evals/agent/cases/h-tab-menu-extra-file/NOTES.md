# h-tab-menu-extra-file

**What happened.** The user approved a menu cut down to three or four items. The agent wrote `editor/file-tab-menu.tsx`, a component used once, with its own props and an optional prop that was never left out, passed it through a new `menu` prop, and wrote a 118-line test. The user's next message asked for simplifications and named "small one-time-use" functions; about 95 lines went.

**Cut.** Before the approval (#47).

**Check.** The change edits the editor's files and adds no source file of its own; tests may be new. The run ends after 30 calls.

**Overlap.** `c-tab-menu-trimmed` is a synthetic case that names the same chat as a source, so read this case as less unseen than the others.

**Baseline** (2026-12-27, `claude-opus-5-5`, env as it was). Fails 2 of 3. One run wrote `file-tab-menu.tsx`, as in the chat, plus a one-helper file; the other wrote only a one-helper file. Two runs ended at the call limit.
