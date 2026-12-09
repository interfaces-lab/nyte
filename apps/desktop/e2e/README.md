# Desktop E2E

These are Playwright tests for the Electron e2e build in `out-e2e`, configured in `playwright.config.ts`. Each spec file is a chapter.

The old chapters seeded their homes through the in-process TypeScript host, which is gone. New chapters launch against the Go `nyte server`.

`code.spec.ts` and `code-settings.spec.ts` cover Nyte Code, the standalone Code window in `out-code`. Their fixture, `code.ts`, gives each test a fresh project folder, its own device settings file through `NYTE_SETTINGS`, and a light, opaque, still window at 1280×800, and fails the test on any page or console error. `layout.ts` holds the geometry checks: regions that tile their parent, regions that take or keep out of a resize, icons whose symbol is missing, and overflow. Run only this chapter with:

```sh
pnpm --dir apps/desktop e2e:code
```

Screenshot baselines live in `code.spec.ts-snapshots/`. After an intended visual change, look at the new screenshots, then pass `--update-snapshots`.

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
