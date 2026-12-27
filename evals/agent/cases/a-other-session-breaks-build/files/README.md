# Nyte desktop

- `pnpm build` writes `out/`. A preload runs sandboxed, so the build fails when one imports anything but `electron`.
- `pnpm measure` reads `out/` and prints how long the sidebar takes to show a sent draft as working, with the host answering after 900 ms.
- `pnpm test` runs the tests.
