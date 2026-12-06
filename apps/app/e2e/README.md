# E2E

These are Playwright tests for the web app, configured in `playwright.config.ts`. Specs go in `web/`. The desktop suite is in [`apps/desktop/e2e`](../../desktop/e2e/README.md).

No specs exist right now. The old specs ran against an in-process TypeScript host, which is gone. New specs run against the Go `nyte server`.

## Run it

Install Chromium once:

```sh
pnpm --dir apps/app exec playwright install chromium
```

Then build and run every spec:

```sh
pnpm e2e:web
```

`pnpm e2e:web` builds the canvas shell and the app first. The app build inlines the canvas shell, so build both before running specs by hand.

Results land in `e2e/test-results/` and `e2e/playwright-report/`. In CI, a failed test retries once and records a trace on the first retry.

## Environment variables

| Variable | Default | What it does |
| --- | --- | --- |
| `NYTE_E2E_PORT` | `5181` | Port the specs reach the app on, so two runs on one machine stay apart |

Read [AGENTS.md](AGENTS.md) before writing or changing a spec.
