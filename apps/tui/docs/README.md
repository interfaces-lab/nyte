# Nyte guide

This guide and its examples ship with the Nyte release you installed. Keep the guide that matches
the `nyte` version you use.

## Get started

Start the Nyte server, then open a chat in the folder you want the agent to work in:

```sh
nyte server start
nyte
```

In the chat, Ctrl+K lists every command. Sign in to a model provider and choose a model there.

To run one prompt and print the answer:

```sh
nyte -p "Summarize this project's README"
```

Run `nyte --help` to list every option.

## Examples

The [examples](examples/README.md) are shell scripts that run `nyte` on a prompt. They use only the
installed `nyte` command, so they need no other packages.

## Where to find this guide

| Install | Guide location |
| --- | --- |
| Install script | `<install-directory>/../share/nyte/<version>/docs/README.md`, by default `~/.local/share/nyte/<version>/docs/README.md` |
| Unpacked archive | `docs/README.md` beside the `nyte` executable |

A release archive records its version in `VERSION` beside the executable.
