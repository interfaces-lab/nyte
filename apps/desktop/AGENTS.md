# Desktop

The macOS app: Electron, React and StyleX. The root [AGENTS.md](../../AGENTS.md) applies in full.

## Layout

- A component, its state and its tests sit together in the feature's folder under `src/renderer`, in files named after the concept.
- What two processes share goes in `src/shared`. Lint blocks imports across processes.

## Principles

- Chats, files, git and processes belong to the server. The app draws them through `@nyte-ai/sdk` and never decides them again.
- Put rules in plain modules without Electron or React, where a unit test reaches them.
- Load `nyte-design` for UI and StyleX, `integrated-browser` for the browser and `verify-chat-orderings` for drafts and transcript batching.

## Tests

Pick the first kind that can show the behaviour:

| File | Runs in | For |
| --- | --- | --- |
| `<source>.test.ts(x)` beside the source | Node, workers shared between files | Rules, stores, component logic |
| `<source>.electron.test.ts` in `src/main` | Node, with `test/fake-electron.ts` as `electron` | What main does with windows, menus and IPC |
| `<source>.leaks.test.ts` in `src/main` | The same | Listeners and objects that must go away |
| `<source>.browser-test.tsx` with a `.test.ts` beside it that calls `testRenderer` | One real Electron, a window per fixture | Layout, focus, pointer, painting |

- Real Electron runs one at a time on a machine. `testRenderer` and `bench/window` queue on `~/.nyte-electron.lock` for up to 2 minutes. When the wait runs out, `lsof ~/.nyte-electron.lock` names the holder. Run the test again once the holder has ended; if it doesn't end, say that the test did not run.
- Never spawn Electron from a scratch script: it doesn't take the lock, and it outlives the script. A new measurement is a section of `bench/window`.
- No automated test mounts a `<webview>`. Check guest placement and focus in the running app, and say that you did or didn't.

## Commands

- Test: `pnpm --dir apps/desktop test <files>`
- Typecheck: `pnpm --dir apps/desktop typecheck`
- Run it: start a server with `NYTE_HOME=/tmp/nyte-<topic> pnpm dev:server`, then `NYTE_HOME=/tmp/nyte-<topic> pnpm dev:desktop` from the repository root. `dev:desktop` connects to the server at `NYTE_HOME` without building or restarting it. If a development window is already open, look at that one instead of starting a second.
- Measure, only when asked: read `bench/window/README.md` first.
