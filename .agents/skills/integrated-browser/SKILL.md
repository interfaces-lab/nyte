---
name: integrated-browser
description: >
  Rules for desktop `<webview>` browser guests (Browser tab, Design board live pages, agent browser
  actions, layering, focus, attach gate, and tests). Not for driving pages with `browser_*` tools
  (use `workbench-browser`).
paths:
  - "apps/desktop/src/main/browser/**"
  - "apps/desktop/src/shared/browser-*.ts"
  - "apps/desktop/src/preload/browser-page.ts"
  - "apps/app/src/browser/**"
  - "apps/app/src/studio/board-pages.ts"
  - "apps/app/src/studio/board-design.tsx"
  - "packages/canvas/src/board/page-frames.ts"
---

# Integrated browser

## Ownership and boundaries

- Main (`apps/desktop/src/main/browser/`) owns the page list, hosting window, and binding; it never creates web contents. Renderer (`BrowserGuestHost` in `apps/app/src/browser/browser-guests.tsx`) mounts one `<webview>` per hosted page and positions it.
- Renderer reaches main only via `BrowserBridge` (`guests`, `attach`, `setShown` from `browser-guests.tsx`; everything else from `apps/app/src/browser/` and `apps/app/src/studio/board-pages.ts`).
- New page state lives on main's surface, publishes `browser_changed`, and applies via `applyBrowserEvent`. `BrowserAgent` (`apps/desktop/src/shared/browser-agent.ts`) is the agent contract; keep `browser-policy.ts` free of `electron`.

## Placement and lifecycle

- **Never move or re-parent a `<webview>` in the DOM** (it reloads the page). `BrowserGuestHost` mounts every guest once in a fixed root layer, keyed by page + generation and sorted by page. Move it only via `placeGuest` (`rect` in CSS px after scale, `scale`, `clip`, `interactive`).
- Tell main only shown vs parked via `setShown` (never coordinates). Showing a page in another window moves and reloads it (bumps `generation`).
- **Park hidden pages 100,000 px off-screen** at their last layout size (`sizeGuest`). Never detach, `display: none`, or `visibility: hidden` (macOS can blank the guest permanently).
- **Keep `painting` pages inside the viewport** at window origin (`opacity: 0`, `z-index: -1`), or frame capture times out. Count any new capture or agent op in the page's `operations`/`captures`.
- HTML fullscreen renders the guest over the window at `layer.fullscreenPage`.

## Layering, pointer, and focus

- Guests sit at `layer.page` (22): above `layer.workbench`, below `layer.chrome`, `layer.floatingContent`, and Base UI portals. Floating UI over a page needs a stacking context above `layer.page`; popups inside a pane must portal to `body`.
- Guests swallow pointer events. Host disables pointer events on non-interactive slots and during trusted primary-button presses or HTML drags started in the app document (`contextmenu` ends the press).
- Custom popups must close on outside `pointerdown`/`click` (replayed by the host from `BROWSER_PAGE_PRESS_CHANNEL` and focus), not `mousedown` or window blur. Subframe presses on an already-focused guest are not reported.
- Navigation, `autofocus`, and `focus()` must not steal keyboard. Focus a guest via `focusGuest` from a user gesture (no-op if non-interactive or `keyOwner` holds keyboard; main's `guest.focus()` does nothing).
- Read guest focus from `guest.focusedFrame`, never `getFocusedWebContents()` or `isFocused()`.
- Send all agent input through CDP (never `sendInputEvent`), wrapped in `keepingKeyboard` (`browser-runtime.ts`) so keyboard focus returns. Make injected scripts idempotent (isolated world wipes on cross-document nav); refs carry snapshot generation.

## Attach gate and trust

- Only Nyte app windows enable `webviewTag`. `hostGuests` (`will-attach-webview`) rejects any `src !== "about:blank"` and any non-guest partition, and replaces preferences with a fixed allow-list (sandbox, contextIsolation, no nodeIntegration, webSecurity, `focusOnNavigation: false`, no nested `webviewTag`, drops element preload/webpreferences/allowpopups). The page preload registers only on the guest session (main frame only).
- Set `partition` before DOM insert; call `attach({ surface, webContentsId, generation })` on first `dom-ready` (`getWebContentsId()` throws at `did-attach`). Main closes unbound guests after 5 s.
- Guest sessions are per owner (workspace / Home). Re-apply page `zoom` on attach and `WINDOW_ZOOM_CHANNEL`. Renderer close/crash/nav calls `releaseWindow` (closes tabs/board pages; agent-held pages move or wait `GUEST_WAIT_MS` = 10 s). Idle non-tab pages reclaim past `WARM_POOL_LIMIT`.
- Permissions are an allow-list in `browser-policy.ts`. Downloads save only on user-only pages (never agent-held). Only panel-held pages emit `browser_open_tab` or open a hardened child window for sized `window.open`. Bad-cert trust is localhost-only, per session, for the current run.

## Design board pages

- The board is a sandboxed iframe: page pixels and stills never enter it. `board-pages.ts` places the live/entered guest via `placeGuest` (clipped to the iframe, interactive only while entered) and draws stills (`captureFrame`) over the iframe.
- Board owns frame state (`still` -> `live` -> `entered`, at most one live/entered). Treat `pages` messages as untrusted: verify a plain string-literal `data-page` in the design source, parse with `parseWebUrl`, cap at 10,000 px and `MAX_PAGE_FRAMES`. At most 5 open board pages (1/s), 3 s grace when a frame disappears.
- Only while `setEntered` is active does preload forward Cmd/Ctrl wheel and pinch (`BROWSER_PAGE_BOARD_CHANNEL` -> `browser_board_wheel`; main multiplies deltas by page zoom, app scales pointer only, never deltas) and main intercepts Esc -> `browser_board_leave` (unless Design Mode is on, where Esc unwinds drag -> Design Mode -> leave).

## Testing

- `testRenderer` has no `webviewTag`. Test guests, focus, and CDP in `*.electron.test.ts` (`runBrowserHarness`, with a shown window for focus grabs), and prove placement/layering/pointer in desktop e2e.
- Send keys meant for main (`before-input-event`) via the guest's `sendInputEvent` (Playwright keyboard hits the app window). Find guests in main by `getType() === "webview"`.
