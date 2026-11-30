# @nyte-ai/app

The Nyte interface. This package holds the React screens, queries and styles shared by the desktop app and the web app. It never talks to a host directly. It reads everything through a `NyteBridge` installed by its embedding. The desktop's bridge reaches the host through Electron's main process. The web app's bridge in `src/web` connects through `@nyte-ai/sdk`.

## Usage

Call `installBridge` from `@nyte-ai/app/contract/nyte.ts` before anything imports `@nyte-ai/app/boot/theme.ts`. That module reads the bridge while it evaluates, and a read before installation throws. The desktop's renderer entry shows the order:

```ts
import "@nyte-ai/app/theme/faces.ts";
import "./install-bridge.ts"; // calls installBridge(bridge)
import "@nyte-ai/app/boot/theme.ts";
import "@nyte-ai/app/theme/focus-modality.ts";
import "@nyte-ai/app/theme/global.css";
```

The web app does the same in `src/web/install.ts`, the first import of `src/web/entry.tsx`.

Then mount `App` from `@nyte-ai/app`. It takes the embedding's product mark as `appIcon`, a light and a dark image, and a router from `createAppRouter`. The desktop passes its day and night icon renders, `build/icon-day.png` and `build/icon.png`.

## Entry points

- `@nyte-ai/app` exports `App`, `createAppRouter`, `queryClient`, `connectLocalHost`, `startRendererStartup` and the window and startup helpers.
- `@nyte-ai/app/contract/*` holds the bridge contract. `bridge.ts` defines `NyteBridge` and the host, usage and browser types. `nyte.ts` exports `installBridge` and the `nyte` object that reads the installed bridge.
- `@nyte-ai/app/vite` holds the Vite plugins an embedding's build needs, such as `deferredChunks` and `stylex`.
- Other modules have their own subpath in `package.json`, such as `@nyte-ai/app/boot/theme.ts`.
- `@nyte-ai/app/e2e/errors`, `@nyte-ai/app/e2e/scenario-d`, `@nyte-ai/app/e2e/scenario-u-fixture` and `@nyte-ai/app/e2e/scenario-u-trace` share helpers with the desktop's end-to-end suite.

Exports are TypeScript source. The embedding's bundler compiles them.

## Web app

Build the static single-page app into `dist`:

```sh
pnpm --dir apps/app build
```

Production serves it at `https://app.nyte.sh`. The app connects to a host at its address, such as the desktop app or the `nyte` CLI on another computer. The browser is only a client. The folders it opens and the edits it makes belong to that host. Phones and browsers are never hosts you can connect to. The [remote access guide](../web/content/docs/remote-access.mdx) has the user steps.

The development server uses port 5179. Add `app.nyte.sh` to the Vercel project and configure its DNS by hand.

### Vercel project

Use `apps/app` as the root directory, the Vite preset, `pnpm build` as the build command and `dist` as the output directory. `vercel.json` holds the single-page rewrite, the security headers, and a setting that turns off Vercel's Git deployments. Keep `vercel.json` a regular file. Git stores a symlink as its target path, and Vercel rejects that as an invalid `vercel.json`.

### Connections

Manual connections and pairing links of the form `/pair#host=<address>` keep only the address in `localStorage`. The host's tailnet policy decides whether this device may connect. The app removes the pairing fragment from the address bar before routing starts. A manual address must use HTTPS, except HTTP on loopback. A self-hosted server must allow the page's origin.

### Security headers

`vercel.json` sets the CSP, HSTS, `nosniff`, frame denial, the referrer policy and permission restrictions. Canvas pages under `/canvas/` get their own stricter policy.

What the policy allows:

- Scripts from the app. Inline scripts and JavaScript eval are blocked. `'wasm-unsafe-eval'` permits WebAssembly for Ghostty and Shiki, not JavaScript eval.
- Workers from first-party URLs and blobs.
- Fonts from bundled files and data URLs.
- Inline styles, because Nyte applies runtime theme variables and layout styles.
- `connect-src` to any HTTPS or secure WebSocket host for manual connections, plus HTTP and WebSocket loopback for local development.

The `connect-src` rule is broad. Injected code could send a stolen credential to another HTTPS host. Restricting scripts reduces that risk but can't remove XSS or token theft.

## Development

```sh
pnpm --dir apps/app test
pnpm --dir apps/app typecheck
```

Some tests run in an Electron renderer for real layout and styles. `test/renderer.ts` builds their fixture with Vite and opens it there. That is the only reason Electron is a dev dependency. The package doesn't use Electron at run time. The web end-to-end suite is in [e2e/README.md](e2e/README.md).

`lint/design-scale.js` is the Oxlint plugin that keeps geometry on the design scale and colors on tokens. The root `oxlint.config.ts` loads it.

Read [AGENTS.md](AGENTS.md) before changing the app.
