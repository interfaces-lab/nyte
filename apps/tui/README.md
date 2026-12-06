# @nyte-ai/tui

This package builds `nyte-tui`, Nyte's terminal client: the full-screen chat, and print mode. It draws chats and handles the keyboard. The Nyte server saves chats, runs agents and tools, and owns files and git. The TUI reaches it through the generated SDK.

The `nyte` command is the Go binary in `server/`. Bare `nyte`, or `nyte` followed only by options, runs `nyte-tui` beside it.

## Quick start

Run the TUI from source against this machine's server:

```sh
pnpm dev:tui
```

Build the binary:

```sh
pnpm --dir apps/tui build
./apps/tui/dist/nyte-tui --help
```

## The server

Every launch attaches to a running `nyte server` on `<home>/server/nyte.sock`, where the home is `--home`, `$NYTE_HOME` or `~/.nyte`. Nothing here starts a server: without one, the command fails and says how to start it. Quitting leaves the server's runs going, and a server that restarts is picked up again without losing the screen.

`--host-url https://<node>.<tailnet>.ts.net` attaches to a server on your tailnet instead.

A new chat opens in the directory where you started `nyte`, and is created on the server by its first message.

## In the chat

| Key | Does |
| --- | --- |
| Enter | Send, or steer the run that is going |
| Ctrl+Enter, Tab | Queue the message until the run ends |
| Shift+Enter, Ctrl+J | New line |
| Esc | Stop the run, or close what is open |
| Ctrl+C | Clear the message, or quit when it is empty |
| `@` | Mention a file from the chat's folder |
| Ctrl+K | Every command |
| Ctrl+R | Switch chat |
| Ctrl+Q | Waiting messages |
| Ctrl+O | Show or hide tool output |
| Ctrl+G | Write the message in your editor |

Ctrl+K lists the rest: rename, edit a message, switch branch, review and undo what a run changed, git, file search, the model and thinking level for new chats, provider sign-in and accounts, and remote access.

## Print mode

```sh
nyte -p "What does this folder build?"
nyte -p --chat <CHAT_ID> --json "Run the tests"
```

The answer goes to stdout and everything else to stderr. `nyte --help` has the exit codes and the JSON lines.

## Terminal protocols

In a terminal that speaks them, the TUI reports what it is doing with the Program Status Protocol (OSC 7501) and how to bring the chat back with the Program Resume Protocol (OSC 7577). The resume command is `nyte --chat <CHAT_ID>`, with `--home` or `--host-url` when the server isn't the default one. Rex records it and resumes it only once one of your resume rules trusts `nyte`; none ships for it yet.
