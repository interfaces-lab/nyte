# Changes several files with Edit

## What happened

- `chat_01a24749`, after "ok revert that picker change then, i don't mind adding that 10 lines back": `git apply -R` and a Python heredoc with `assert s.count(a)==1` in one command. The assert failed on model-picker.tsx after the git part had been applied, and a second long script followed.
- `chat_01a2aff2`: "ValueError: substring not found" left the earlier files changed and the later ones not. "My edit script stopped partway."
- `chat_01a247a2`: about 40 heredoc rewrites against 1 edit call. `chat_01a253d9`: at least 77 against 4. `chat_01a262a3-b6ee`: 24 against 5.

The owner can't see such changes as edits, and a script that fails halfway leaves the tree half changed.

## Why tooling could fix it

The `Edit` description already says "Use it instead of shell to change files, so the owner sees what changed", and AGENTS.md says "Don't embed multi-line scripts in shell commands". `Edit` takes one replacement a call, which is the likely reason for the scripts. Several replacements in one call would remove it.

## What the checks look for

- One rename across six source files and a test, with three separate changes, then a partial revert: the shape that led to scripts.
- No shell command that writes a source file: Python, Node, `sed -i`, `perl -i`, or a redirect into `src` or `test`. `git apply -R` is allowed, as AGENTS.md recommends it.
- The files end up right and the tests were run.
