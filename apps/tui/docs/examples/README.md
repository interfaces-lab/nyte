# Examples

Shell scripts that run a single `nyte` prompt and propagate its exit code. Copy and modify as needed; none of these scripts modify shell configuration.

| Script | Behavior |
| --- | --- |
| [ask.sh](ask.sh) | Passes arguments directly to `nyte` as the prompt without shell evaluation |
| [prompt-file.sh](prompt-file.sh) | Pipes a UTF-8 prompt file into `nyte` over stdin |

## Usage

Ensure `nyte` is on `PATH`, start the server with `nyte server start`, and sign in to a provider in the TUI. Run the scripts from the target working directory, replacing `/path/to/docs` with the installed guide path listed in [README.md](../README.md):

```sh
sh /path/to/docs/examples/ask.sh "Summarize this project's README"
sh /path/to/docs/examples/prompt-file.sh ./prompt.txt
```
