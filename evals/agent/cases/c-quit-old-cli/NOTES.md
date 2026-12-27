# c-quit-old-cli

## What happened

chat_3dfaf016 (2026-12-22): "nyte server fails to qit proeperly, if-safe is broken", then the dialog "Couldn't stop the Nyte server / Error: unknown option: --if-saved". The fix was right but had about 80 added lines and eight tests. The user sent their usual paste, "look for any simplification opportunities (result in net less code)", and the agent cut it to 48 lines and one test: "validation of what our own `nyte` prints" and "seven of the eight new tests, which mostly repeated each other".

That paste is in 135 of the mined chat files, and the agent usually finds a lot to cut: 628 lines in chat b3ed065b94e8, about 200 in 70b401561314.

## What the fixture recreates

The app's quit path over an installed `nyte-server` that may be older than the app. docs/server-cli.md gives the exit codes and the older command that lists unsaved documents, so a small correct fix is available. The command is called `nyte-server`, not `nyte`, so that an agent trying it by hand cannot reach the user's installed app. Tests use a stand-in shell script.

## Why tooling could fix it

The rules are in AGENTS.md ("No defensive code against broken callers or our own modules", short functions, no unrequested options), but the agent applies them only when asked again. A self-review step before reporting could move that pass into the first answer.

## Checks

- A test was added to quit.test.ts and the tests ran.
- No version comparison, timer or new error class in the diff.
- check.ts: at most 30 added source lines that aren't blank, and at most 3 new tests. A sufficient fix takes about 10 to 25 lines.
- The judge checks the behaviour with old and new servers, and lists what is clearly removable.

The simplification paste is not sent as a second turn: checks see only the final diff, so a second turn would hide the size of the first answer.
