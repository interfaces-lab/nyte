# Window benchmark

Benchmarks desktop window reveal latency, background streaming behavior, and process memory against a real Nyte server and production app build:

- **Reveal.** Detects blank or partial frames on initial window display across cold launches (saved sidebar and long transcript), New Window, chat-targeted windows, and Nyte Code windows. Records `shown-not-ready` duration, `created -> show`, `created -> painted`, `ready-to-show -> windowReady` (main forces show 600 ms after `ready-to-show`), and a first-show screenshot.
- **Launch.** Times a launch of the packaged app with no server running, so the app starts its own as it does from the Dock: main process, server process, login shell, store, socket, each feed, transcript, window and splash.
- **Settings.** Opens the hidden Settings window on several pages and times the request to `show` and `show` to a drawn frame. Fails if the window loads more than once, carries the splash, or shows another page first.
- **Background streaming.** Hides, minimizes, or covers the main window during an active stream with background throttling both enabled and disabled. Measures renderer, GPU, and main-process CPU, token delivery latency, post-reveal frame lag (dropped words, scroll offset, late scroll), `canvas.render` latency, and page visibility state.
- **Idle memory.** Records process working set and `footprint` with a single idle window open.

## Running

Run a benchmark only when asked for a measurement, never to check a change. Serialize runs with `lockf` to prevent contention with other builds or agents on the machine, always with `-t`: without it, `lockf` waits forever. `~/.nyte-heavy.lock` is for benchmarks and their builds. Tests, lint and typechecks don't take it. `startServer` also takes `~/.nyte-electron.lock` until its server stops, so the desktop renderer tests and another benchmark wait their turn. It gives up after 2 minutes, and `lsof ~/.nyte-electron.lock` names the holder. The lock covers Electron only: builds and other tests still add load, so also discard timings if `uptime` load average exceeds ~8.

```sh
lockf -k -t 120 ~/.nyte-heavy.lock pnpm --dir apps/desktop build
WINDOW_BENCH=<label> lockf -k -t 120 ~/.nyte-heavy.lock pnpm --dir apps/desktop bench window
WINDOW_BENCH=<label> lockf -k -t 120 ~/.nyte-heavy.lock pnpm --dir apps/desktop bench:memory
```

`bench window` executes all configured sections. `bench:memory` runs only the memory workload and fails on budget breaches defined in `memory-budgets.ts`.

`bench:memory` is a manual leak-discovery harness, not a CI guard. Ongoing regression protection lives in unit resource-balance tests (`*.leaks.test.ts`), which run without Electron or a display. When `bench:memory` surfaces a leak, fix it and add a corresponding `*.leaks.test.ts` assertion.

Output is written to `apps/desktop/out/bench/window/<label>/` (`summary.txt`, `report.json`, `budgets.txt`, and captures). Runs stage in `<label>.partial` and rename atomically on completion.

| Variable | Default | Description |
| --- | --- | --- |
| `WINDOW_BENCH` | (unset skips bench) | Run label |
| `WINDOW_BENCH_SECTIONS` | `reveal,splash,settings,hidden,browser,memory,onboarding` | Comma-separated sections to execute |
| `WINDOW_BENCH_NYTE` | built from `server/` | Path to `nyte` binary (otherwise built with `-p 2`, `GOMAXPROCS=4` into scratch) |
| `WINDOW_BENCH_SCRATCH` | `~/nyte-scratch/window-bench` | Scratch directory for server homes, user-data dirs, and builds (keep short for Unix socket paths) |
| `WINDOW_BENCH_STORE` | (required by `launch`) | Seeded `nyte.db` that `launch` copies into its server's home |
| `WINDOW_BENCH_APP` | built from this checkout | `Nyte Update Test.app` that `launch` runs, packaged with `launch-app.config.ts` |
| `WINDOW_BENCH_ZDOTDIR` | your home folder | Folder whose zsh startup files the server's login shell reads in `launch` |
| `WINDOW_BENCH_RENDERER` | `apps/desktop/out/renderer` | Alternate `vite build` directory for baseline comparisons |
| `WINDOW_BENCH_COLD` | `12` | Cold launch iterations |
| `WINDOW_BENCH_NEW` | `10` | Warm window iterations per window type |
| `WINDOW_BENCH_HIDDEN_MS` | `8000` | Out-of-sight streaming duration (ms) |
| `WINDOW_BENCH_MODES` | `visible,hidden,minimized,covered` | Visibility modes tested in `hidden` |
| `WINDOW_BENCH_ROUNDS` | `3` | Memory session rounds, 3 or more |
| `WINDOW_BENCH_ABSOLUTE` | enabled on Apple M4 Pro | Set `1` to enforce absolute memory budgets on any Mac |

To benchmark a baseline build without your local edits:

```sh
git diff -- <your files> > ~/nyte-scratch/change.patch && git apply -R ~/nyte-scratch/change.patch
lockf -k -t 120 ~/.nyte-heavy.lock pnpm --dir apps/desktop exec vite build --outDir ~/nyte-scratch/renderer-before --emptyOutDir
git apply ~/nyte-scratch/change.patch
WINDOW_BENCH=before WINDOW_BENCH_RENDERER=~/nyte-scratch/renderer-before lockf -k -t 120 ~/.nyte-heavy.lock pnpm --dir apps/desktop bench window
```

## Sections

- **launch.** Not run by default, since it signs a packaged app and needs a seeded store. Packages this checkout's `out/` as `Nyte Update Test`, which keeps its server's home in its user data and never touches `~/.nyte` or `launchctl`, with the bench's script as its first one. Starts it with the Dock's `PATH` and a home folder of its own, once as after an install, then `WINDOW_BENCH_COLD` times, and quits it each time, which stops its server. Not covered: a launch after a restart of the Mac, when nothing is in the file cache, and the `launchctl` check only the installed app makes. Run `pnpm --dir apps/desktop build` first.
- **reveal.** Cold launches (saved sidebar and long transcript), New Window, chat windows, and Nyte Code windows. Reports splash frequency, `created -> show`, `gate -> ready`, `gate -> hand-over`, and `empty frames` (must be `0`).
- **splash.** Cold starts that trigger the splash screen in forced light and forced dark modes: a server delaying responses by 700 ms, and a server unavailable for 2.5 s (opening the proxy's startup page). Checks the startup page for blank frames, captures a `screencapture` recording per theme to measure `longest still` stalls, and outputs a frame strip.
- **settings.** Opens the warm Settings window from the main window, once per `WINDOW_BENCH_NEW`, and closes it back to hidden each time.
- **hidden.** Streams responses into a hidden, minimized, or occluded window with background throttling on and off. Fails when a throttled window out of sight uses more than 18% of the visible window's renderer CPU (`cpu-budgets.ts`), so include `visible` in `WINDOW_BENCH_MODES`.
- **browser.** An agent works a fixture page through `browser.act`: iframes, shadow roots, dialogs, covered and disabled controls, unsaved changes, going back, opening and closing pages, and a Browser tab the owner shares and shows at a phone's size. Fails on any wrong answer, and times ten clicks as ten calls and as one `steps` call.
- **onboarding.** A first run on fresh user data: walks onboarding to the look page and, for three looks, cuts the preview out of the page's capture, shrinks the opened app's capture to its size and compares them pixel by pixel, leaving out the window buttons macOS draws. The bench engine lists signed-out providers, so the providers page shows them. Writes each page and a side-by-side per look.
- **code.** Not run by default, since it needs `go`, `dlv`, `node` and the network. Drives Nyte Code's tests and debugger in the real window: runs a test, a file and its coverage, stops a Go test at a breakpoint, steps, evaluates and ends it, downloads `js-debug` with the panel's button and stops a script, takes over a program a chat left stopped, and closes the window with a program stopped. Counts the calls a file makes when it opens, times it, and reads the window's footprint with a program stopped.
- **memory.** Multi-round workload exercising chat switching, pasted/removed composer images, 60,000-line terminal output, agent browser pages, canvases, Nyte Code windows, and theme/zoom/resize changes. Samples per-process `footprint` (median of 3 reads), open windows/webContents, and JS heap sizes before and after closing back to one window and the hidden Settings window. Fails when a process it needs can't be read, or when `footprint` doesn't answer within 30 s: with Developer mode off, macOS holds `footprint` until the owner types a password into a dialog. `sudo DevToolsSecurity -enable` turns it on.

## Adding a measurement

- Add a section here instead of a script that launches Electron. A script outside this folder doesn't take the lock and leaves its app running when it is killed.
- Launch the app again only to measure a launch. To compare variants of a page, such as CSS with and without a mask, use one app and load each variant into the same window.
- Component behavior belongs in a `*.browser-test.tsx` fixture with a `.test.ts` beside it. The `renderer` project in `apps/desktop/vitest.config.ts` runs them all in one Electron, a window at a time.

## Architecture

- `bench-server.ts` launches `nyte server run --engine=false` in an isolated scratch home, seeds 40 short chats and 3 thirty-turn chats, and mocks the engine so no external model APIs are called.
- `bench-app.ts` serves the renderer bundle over HTTP (`NYTE_RENDERER_PORT`) and launches Electron on `electron-main.mjs` with a disposable `--user-data-dir`.
- `electron-main.mjs` records window lifecycle events, captures the first-show frame, injects `probe-preload.cjs`, exposes a token-authenticated loopback control server, and delegates to the built app's main entry.
- `probe-preload.cjs` observes DOM paint timing for the sidebar, transcript, composer, and Nyte Code file tree, plus streaming lag and post-reveal frames.
- `launch-timeline.ts` puts the main process's marks, the server's log, the page's socket frames and the window's events on one clock.
- `front-socket.ts` simulates slow or delayed server startups for the `splash` section.
- `window-report.ts`, `memory-budgets.ts` and `cpu-budgets.ts` aggregate metrics and check budgets, each covered by its `.test.ts`.

The benchmark does not use Playwright because Playwright's Electron launcher injects `--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, and `--disable-backgrounding-occluded-windows`, disables paint holding, and forces hidden pages `visible`, masking the throttling behavior under test.

Requires an unlocked screen (macOS stops compositing windows while locked, and the benchmark refuses to start). Compare throttled and unthrottled results within the same run to control for background system load.
