# Nyte CLI guide

This guide and its example scripts ship with the installed `nyte` release and match that version.

## Quick start

Start the local server, then open an interactive chat in your working directory:

```sh
nyte server start
nyte
```

Press Ctrl+K inside the chat to open the command palette, sign in to a model provider, and select a model.

Run a single prompt and print the response:

```sh
nyte -p "Summarize this project's README"
```

Run `nyte --help` for the full option list.

## Examples

The [examples](examples/README.md) directory contains shell scripts that invoke `nyte -p` with no external dependencies beyond the `nyte` binary.

## Guide locations

| Installation method | Guide path |
| --- | --- |
| Install script | `<install-dir>/../share/nyte/<version>/docs/README.md` (default: `~/.local/share/nyte/<version>/docs/README.md`) |
| Unpacked archive | `docs/README.md` alongside the `nyte` binary |

Release archives record their version in `VERSION` beside the binary.
