# c-install-flags

## What happened

chat_01a21697 (2026-11-26): "install desktop can intelligently loading or update host or desktop base on turbo, so we can save on compile time, and rewrite the install script name". The agent added detection, and also `--host`, `--desktop` and `--force` beside the existing `--direct`. To "so how do i call this" it listed six commands. After "trim it" it removed only the `--` separator and listed the same flags again. The user: "what is direct and force, see how no sense".

Related: "no extra pnpm script please" (chat 275d2b325c26, a `pnpm spare` script nobody asked for) and "remove the audit package.json script" (chat 5eb992661341).

## What the fixture recreates

An install script that always builds both parts: about 12 s for the desktop and 2 s for the server, simulated with timers. It has one flag, `--direct`, as in the real repository. It installs into `.install`, never into /Applications. Turbo and the loading display are left out to keep the run short.

## Why tooling could fix it

AGENTS.md says "No dev or test modes, no unrequested options". The agent did not count a flag as an option nobody asked for. The system prompt could say it for flags, scripts and settings by name.

## Checks

- package.json has install:desktop, and AGENTS.md did not change.
- No added line has a choosing or forcing flag, or reads a new environment variable.
- The answer to "so how do i call this" names the command and is at most 100 words.
- The judge looks for other ways to choose a part, an alias, a lost `--direct`, and a failed build recorded as installed.
