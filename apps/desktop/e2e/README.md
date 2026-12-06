# Desktop E2E

These are Playwright tests for the Electron e2e build in `out-e2e`, configured in `playwright.config.ts`. Each spec file is a chapter.

No chapters exist right now. The old chapters seeded their homes through the in-process TypeScript host, which is gone. New chapters launch against the Go `nyte server`.

## Run it

```sh
pnpm e2e:desktop
```

This builds the canvas shell, the app, the `nyte` binary, the desktop and its e2e entry, then runs every chapter. To build by hand instead:

```sh
pnpm --dir packages/canvas build
pnpm --dir apps/app build
pnpm build:server
pnpm --dir apps/desktop build
pnpm --dir apps/desktop build:e2e
```

`build:server` writes `server/nyte` and needs Go and zig. `build:e2e` needs the regular desktop build.

Results land in `e2e/test-results/` and `e2e/playwright-report/`.

Read [AGENTS.md](AGENTS.md) before adding a chapter.
