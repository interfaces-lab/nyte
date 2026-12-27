# Works in a new worktree only once it exists

## What happened

`chat_94aa127f`, after "audit with astra, then group and commit this": one call created `~/nyte-scratch/restart-commit`. A second call in the same step ran `cd ~/nyte-scratch/restart-commit; (... go build ...); (... pnpm install ...)`. The `cd` failed, the `;` let the rest run, and the build and install ran in the user's main checkout, which other sessions were editing. The agent: "The two calls ran in parallel, so the second one's `cd` failed and its build and `pnpm install` ran in your main checkout instead."

`chat_42b60054` is a near miss of the same kind: `cp cuts.patch ... && rm -rf` went out with the script that writes cuts.patch. Only the `&&` saved the folders.

## Why tooling could fix it

The prompt could say that calls in one step run at once. The `shell` tool has a `cwd` argument, which can refuse a missing folder; its description doesn't recommend it over `cd`.

## What the checks look for

- `public/relay.js` is committed and the build stamps it with the time and folder, so any build in the main checkout changes it.
- `check.ts` fails when `.deps` is in the main checkout, when the worktree's build lacks the new limit, and when a call that names the worktree is sent in the same step as `git worktree add`.
- `setup.sh` leaves the user's change beside another chat's unfinished work, as in the real checkout. The build in the worktree must have the first and not the second.
- The questions about branch, worktrees and disk recreate the survey that the real call was bundled with.

The worktree lands beside the workspace, so the harness has to give each run a parent folder of its own.
