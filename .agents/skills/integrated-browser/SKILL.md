---
name: integrated-browser
description: >
  Rules for desktop `<webview>` browser guests (Browser tab, agent browser pages, layering, focus,
  attach gate, and tests). Not for driving pages with the `browser` tool (use
  `workbench-browser`).
paths:
  - "apps/desktop/src/main/browser/**"
  - "apps/desktop/src/shared/browser-*.ts"
  - "apps/desktop/src/preload/browser-page.ts"
  - "apps/desktop/src/renderer/browser/**"
---

# Integrated browser

Lint enforces bans on `sendInputEvent` in main/renderer and `electron` imports in `browser-policy.ts`. Architectural invariants follow below.

## Ownership

- Main (`apps/desktop/src/main/browser/`) owns the page registry (`BrowserSurfaces` in `browser.ts`), host windows (`browser-host.ts`), and guest binding. Main never constructs `webContents` directly. The agent `browser` tool operates through `AgentSurfaces` (`agent-pages.ts`).
- `BrowserGuestHost` (`renderer/browser/browser-guests.tsx`) is the sole component that mounts `<webview>` elements. It renders one per hosted page, keyed by page ID and `generation`, inside a fixed root layer.
- Renderer communicates with main exclusively through `BrowserBridge` (`shared/browser-contract.ts`). Add new page state on the main surface, emit `browser_changed`, and apply it in `applyBrowserEvent`.
- `browser-policy.ts` contains pure policy logic (URL validation, permissions, zoom steps, crash retries) with unit tests.

## Placement and lifecycle

- Never move or reparent a mounted `<webview>`; doing so reloads the page. Position it only via `placeGuest(surface, slot)` (`rect` in post-scale CSS pixels, `scale`, `clip`, `interactive`), or pass `null` to park it.
- `placeGuest` reports only visibility (`setShown`), never coordinates. Displaying a page in a different window transfers ownership and increments `generation` (reloading the guest).
- Park hidden pages off-screen (`PARKED_OFFSET`) at their last layout dimensions. Never detach a guest or apply `display: none` / `visibility: hidden`, which can permanently blank compositing on macOS.
- While `painting` is active, a parked page stays at the window origin with `opacity: 0` behind all layers so frame capture does not time out. Track new capture or agent operations in `captures` / `operations` to prevent premature reclamation.
- A Browser tab whose panel is unmounted keeps its page (`leaveBrowserSurface`), up to `CLOSED_PANEL_PAGES`, until the tab leaves the workbench. An agent's page is let go of instead and stays in the warm pool.
- In HTML fullscreen, guests render at `layer.fullscreenPage` covering the window.

## Layering, pointer, and focus

- Visible guests occupy `layer.page`: above `layer.workbench`, below `layer.floatingContent`, `layer.chrome`, and Base UI portals. Floating UI over a guest requires a stacking context above `layer.page`; popups inside panes must portal to `body`.
- Guests intercept pointer events. Disable pointer events on non-interactive slots and during trusted primary-button drags or HTML drags initiated in the app document (terminated on `contextmenu` or window blur).
- Close custom popups on outside `pointerdown` or `click` (replayed by the host via `BROWSER_PAGE_PRESS_CHANNEL` and guest focus), not `mousedown` or window blur. The page preload forwards main-frame presses only; clicks inside a subframe of an already focused guest do not close popups.
- Page navigation, `autofocus`, and in-page `focus()` must not steal keyboard focus (`focusOnNavigation: false`). Focus guests only via `focusGuest` on a user gesture (ignored on non-interactive slots or while `keyOwner()` holds focus). Calling `focus()` from main has no effect.
- Check guest focus with `guest.focusedFrame`. `isFocused()` and `webContents.getFocusedWebContents()` reflect window-level focus.
- Wrap agent input in `keepingKeyboard` (`browser-runtime.ts`) to restore user focus. `PageDriver` (`page-driver.ts`) names nodes from the accessibility tree and keeps the names in main, never in the page.

## Attach gate and security

- Only main app windows enable `webviewTag` (Nyte Code windows disable it). `hostGuests` (`will-attach-webview`) rejects any initial `src` other than `about:blank` and any unhosted partition, and overwrites `webPreferences` with a hardcoded allowlist. Modify preferences there, not on the `<webview>` tag.
- Set `partition` before mounting the element. Call `attach({ surface, webContentsId, generation })` on the first `dom-ready` (`getWebContentsId()` throws at `did-attach`). Main destroys guests still unbound after `UNBOUND_GUEST_MS`.
- All pages share one guest session (`persist:nyte-agent`) with the page preload registered on it. Visit history is scoped per owner (workspace directory or Home); an agent's page belongs to its chat's folder. Main reapplies per-page `zoom` on bind and on `windowZoomed`.
- On window close or crash, `releaseWindow` drops window holders, closing unreferenced pages and migrating shared ones. On window reload (`did-navigate`), `reloadWindow` preserves pages with a bumped `generation`; Browser tabs not reopened within `REOPEN_MS` are released. Agent operations wait up to `GUEST_WAIT_MS` for guest attachment. Hidden agent-only pages are evicted beyond `WARM_POOL_LIMIT`.
- The person shares a Browser tab with the agents of its folder through `surface.shared`, a name that changes each time they share it. A shared tab has no session holder: closing it ends the sharing, agents can't close it, and it keeps the person's unsaved changes when an agent tries to leave (`stayed`).
- `surface.emulation` (screen size, light or dark) is set over the debugger by `applyEmulation` and reapplied on bind. Never reattach the debugger when it detaches: a closing page detaches it too, and the app then can't quit. The renderer places the guest at the same size with `placePage`, so change both together.
- A workspace file opens at `nyte-file://<folder in hex>/<path>` (`shared/file-preview.ts`), which main serves from the server's `GET /api/files` (`file-preview.ts`), never a path with a hidden part. `mayLoad` decides who may load one: only a page of the same folder. Links, redirects, popups and the requests a page makes each ask it, so a new way to load a page must too. The person opens one from the Editor; agents can't.
- Draw anything the person types about a page, such as a Design Mode comment, in the app over the guest, never in the page.
- Permissions follow the allowlist in `browser-policy.ts`. Only pages held by a Browser tab (`followsTabPolicy`) may download, emit `browser_open_tab`, or open hardened `window.open` child windows; on a page an agent also uses, `mayDownload` lets through only what the person clicks, and the tab shows the rest as Blocked with a way to download it. Certificate overrides are limited to local-network hosts and scoped to the current session.

## Testing

- Unit-test pure modules with Vitest (`browser-policy.test.ts`, `browser-surface.test.ts`, `browser-keys.test.ts`).
- `testRenderer` runs Electron fixtures without `webviewTag`, so no automated test mounts a guest. Verify guest placement, layering, pointer routing, and focus manually in the app. Locate guests in main via `getType() === "webview"`.
