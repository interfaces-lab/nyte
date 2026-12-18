# Window bench

Measures two things about the desktop app's windows, against a real Nyte server and the built app:

- **Reveal.** Whether a window shows before what it opens on has drawn: cold launches with a saved layout (sidebar and a long transcript), New Window, a new window opened on a chat, and Nyte Code windows. For each it reports the time on screen before every part was painted (`shown-not-ready`), creation → show, creation → painted, the time from `ready-to-show` to `windowReady` (main shows the window anyway 350 ms after `ready-to-show`), and a picture taken as the window showed.
- **A window out of sight.** While an answer streams into the main window, it hides, minimizes or covers it, with background throttling on and off. It reports renderer, GPU and main CPU while out of sight, how long streamed words take to reach the page, what the first frames after the reveal hold (words behind, distance from the end, a late scroll), how long a `canvas.render` takes, and the page's visibility.

It also records each process's working set and `footprint` at idle with one window open.

## Run it

Three agents share this Mac: run every bench under the shared lock, one at a time, and don't trust timings taken while `uptime` shows a load above about 8.

```sh
lockf -k ~/.nyte-heavy.lock pnpm --dir apps/desktop build
WINDOW_BENCH=<label> lockf -k ~/.nyte-heavy.lock pnpm --dir apps/desktop bench window
WINDOW_BENCH=<label> lockf -k ~/.nyte-heavy.lock pnpm --dir apps/desktop bench:memory
```

`bench window` runs every section; `bench:memory` runs only the memory session and fails when it is over a budget in `memory-budgets.ts`.

`bench:memory` is a manual tool for finding new leaks, not the guard against them: it launches the app and runs a session that takes real memory, so nothing runs it on its own. Leaks are guarded by the resource-balance tests in the normal unit tests (`*.leaks.test.ts`), which need no Electron and no screen. When the session finds a leak, fix it and add one of those tests, which counts the resource it leaked.

The report goes to `apps/desktop/out/bench/window/<label>/`: `summary.txt`, `report.json`, `budgets.txt` and the pictures. A run writes to `<label>.partial` and replaces `<label>` only once it has finished.

| Variable | Default | What it sets |
| --- | --- | --- |
| `WINDOW_BENCH` | (unset skips the bench) | The run's label. |
| `WINDOW_BENCH_SECTIONS` | `reveal,splash,hidden,memory` | Which sections to run. |
| `WINDOW_BENCH_NYTE` | built from `server/` | The `nyte` binary to run. Without it the bench builds one (`-p 2`, `GOMAXPROCS=4`) into its scratch folder. |
| `WINDOW_BENCH_SCRATCH` | `~/nyte-scratch/window-bench` | Where server homes, user-data folders and builds go. Keep it short: a server home holds Unix sockets. |
| `WINDOW_BENCH_RENDERER` | `apps/desktop/out/renderer` | Another `vite build` output to serve, to measure a build without your change. |
| `WINDOW_BENCH_COLD` | 12 | Cold launches. |
| `WINDOW_BENCH_NEW` | 10 | Windows of each kind opened in a running app. |
| `WINDOW_BENCH_HIDDEN_MS` | 8000 | How long the window stays out of sight. |
| `WINDOW_BENCH_MODES` | `visible,hidden,minimized,covered` | Which out-of-sight modes to run. |
| `WINDOW_BENCH_ROUNDS` | 3 | Rounds of the memory session. |
| `WINDOW_BENCH_ABSOLUTE` | on for an Apple M4 Pro | `1` checks the absolute memory budgets on any Mac. |

To compare against the code before a change, build that renderer elsewhere and serve it:

```sh
git diff -- <your files> > ~/nyte-scratch/change.patch && git apply -R ~/nyte-scratch/change.patch
lockf -k ~/.nyte-heavy.lock pnpm --dir apps/desktop exec vite build --outDir ~/nyte-scratch/renderer-before --emptyOutDir
git apply ~/nyte-scratch/change.patch
WINDOW_BENCH=before WINDOW_BENCH_RENDERER=~/nyte-scratch/renderer-before lockf -k ~/.nyte-heavy.lock pnpm --dir apps/desktop bench window
```

## Sections

- **reveal**: cold launches with a saved layout (sidebar and a long transcript), New Window, a window opened on a chat, and Nyte Code windows. Per kind: how often the splash showed, how long the window stayed hidden (created → show), the page's gate → ready and gate → hand-over, and frames on screen that lacked a part with no splash over them (`empty frames`, which must be 0).
- **splash**: cold starts that need the splash, with the owner's theme forced light and forced dark: a server whose answers come 700 ms late, and one that isn't up for 2.5 s, so the window opens on the proxy's starting page. It samples the starting page for blank frames, records one start of each theme with `screencapture` and reads the recording for stalls (`longest still`), and leaves a frame strip beside it.
- **hidden**: an answer streaming into a window that is hidden, minimized or covered, with background throttling on and off.
- **memory**: a long session (chat switches, images pasted into the composer and taken out, a terminal printing 60,000 lines, an agent opening browser pages and drawing canvases, code windows, theme, zoom and size changes), sampling every process's `footprint` (the median of three reads), main's windows and web contents, and the JS heaps, then everything closed back to one window.

## How it works

- `bench-server.ts` runs `nyte server run --engine=false` in a home of its own under the scratch folder, seeds 40 short chats and 3 thirty-turn ones, and plays the engine itself, so no model is called and no tokens are spent.
- `bench-app.ts` serves the renderer as plain files on a port the app's proxy forwards pages to (`NYTE_RENDERER_PORT`), and starts Electron on `electron-main.mjs` with a throwaway `--user-data-dir`.
- `electron-main.mjs` notes every window's events, takes a picture on its first show, registers `probe-preload.cjs` in every page, takes the bench's calls on a loopback port behind a token, and then starts the built app's own main.
- `probe-preload.cjs` watches the page from its own world: when the sidebar's rows, the transcript, the composer or the code window's file tree first appear and the frame that painted them, how far a streamed answer has got, and the frames after a reveal.
- `front-socket.ts` stands in for a slow or late server for the splash section; `memory-budgets.ts` holds the budgets and `checkMemory`.
- `window-report.ts` and `memory-budgets.ts` turn what was seen into numbers and breaches; `window-report.test.ts` and `memory-budgets.test.ts` check them.

The bench doesn't use Playwright. Its Electron loader appends `--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows` and turns off paint holding, and the focus emulation it sets on every page keeps a hidden page `visible`. Under Playwright a hidden window is never throttled, which hides exactly what this bench measures.

It needs an unlocked screen: macOS draws no window while the screen is locked, and the bench refuses to start then. Other work on the machine moves the CPU figures between runs, so compare throttled with unthrottled within one run.
