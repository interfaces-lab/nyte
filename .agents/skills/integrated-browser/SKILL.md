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

Lint already rejects `sendInputEvent` in main and renderer, and an `electron` import in `browser-policy.ts`. The rest is here.

## Where things live

- Main (`apps/desktop/src/main/browser/`) owns the page list (`BrowserSurfaces` in `browser.ts`), the hosting windows (`browser-host.ts`) and the binding. It never creates web contents. The agent's `browser` tool drives its pages from `agent-pages.ts`, through `AgentSurfaces`.
- The renderer's `BrowserGuestHost` (`renderer/browser/browser-guests.tsx`) is the only code that creates a `<webview>`. It mounts one per hosted page, keyed by page and `generation`, in a fixed root layer.
- The renderer talks to main only through `BrowserBridge` (`shared/browser-contract.ts`). New page state lives on main's surface, publishes `browser_changed` and applies through `applyBrowserEvent`.
- `browser-policy.ts` holds the pure rules (URLs, permissions, zoom steps, crash retries) with their tests.

## Placement and lifecycle

- Never move or re-parent a mounted `<webview>`: it reloads the page. Place it only with `placeGuest(surface, slot)`, where `slot` is `rect` in CSS px after scale, `scale`, `clip` and `interactive`, or `null` to park.
- `placeGuest` tells main only shown or parked (`setShown`), never coordinates. Showing a page in another window moves it there and reloads it (main bumps `generation`).
- Parked pages sit off-screen (`PARKED_OFFSET`) at their last layout size. Never detach a guest or hide it with `display: none` or `visibility: hidden`: macOS can blank it for good.
- A parked page that is `painting` stays at the window origin with `opacity: 0` behind everything, or frame capture times out. Count any new capture or agent operation in the surface's `captures` or `operations`, which also keeps it from being reclaimed.
- In HTML fullscreen the guest covers the window at `layer.fullscreenPage`.

## Layering, pointer, and focus

- Shown guests sit at `layer.page`: above `layer.workbench`, below `layer.floatingContent`, `layer.chrome` and Base UI portals. Floating UI over a page needs a stacking context above `layer.page`; a popup inside a pane portals to `body`.
- Guests swallow pointer events. The host turns them off on non-interactive slots and while a trusted primary-button press or an HTML drag started in the app document is under way (`contextmenu` and window blur end it).
- A custom popup closes on outside `pointerdown` or `click`, which the host replays from `BROWSER_PAGE_PRESS_CHANNEL` and from guest focus, not on `mousedown` or window blur. The page preload reports presses from the main frame only, so a press in a subframe of an already focused guest reaches no popup.
- Navigation, `autofocus` and `focus()` in a page must not take the keyboard (`focusOnNavigation: false`). Focus a guest with `focusGuest` from a user gesture. It does nothing on a non-interactive slot or while `keyOwner()` holds the keyboard. Calling `focus()` on the guest from main does nothing.
- Ask whether a guest has focus with `guest.focusedFrame`. `isFocused()` and `webContents.getFocusedWebContents()` answer for the window.
- Wrap agent input in `keepingKeyboard` (`browser-runtime.ts`) so the user's keyboard focus comes back. Agent refs are `data-nyte-ref` attributes the snapshot script writes into the page; a navigation drops them, and the script reuses the ones it finds, so keep it safe to run twice.

## Attach gate and trust

- Only app windows enable `webviewTag` (Code windows don't). `hostGuests` (`will-attach-webview`) rejects any `src` but `about:blank` and any partition it doesn't host, and replaces the guest's web preferences with its fixed list. Change that list there, never on the element.
- Set `partition` before inserting the element. Call `attach({ surface, webContentsId, generation })` on the first `dom-ready`: `getWebContentsId()` throws at `did-attach`. Main closes a guest still unbound after `UNBOUND_GUEST_MS`.
- Every page shares one guest session (`persist:nyte-agent`); the page preload registers on it. Visit history stays per owner (folder or Home). Main re-applies a page's own `zoom` when it binds and when the window's zoom changes (`windowZoomed`).
- When a window closes or crashes, `releaseWindow` drops its holders: pages nobody else holds close, the rest move to another window. When it reloads (`did-navigate`), `reloadWindow` keeps its pages on it with a new `generation` for the next page to mount; a Browser tab that page doesn't `open` again within `REOPEN_MS` is released as on close. An agent call waits up to `GUEST_WAIT_MS` for its page's guest to attach. Hidden pages held only by agent sessions are reclaimed past `WARM_POOL_LIMIT`.
- Permissions are the allow-list in `browser-policy.ts`. Only pages held by a Browser tab (`followsTabPolicy`) download, emit `browser_open_tab`, or open a hardened child window for `window.open`; a download is refused while an agent session also holds the page. Certificate trust is offered only for local-network hosts, kept per session for the current run.

## Testing

- Test the pure parts in Vitest beside them (`browser-policy.test.ts`, `browser-surface.test.ts`, `browser-keys.test.ts`).
- `testRenderer` runs a fixture in a real Electron window but without `webviewTag`, so no test mounts a guest. Check guest placement, layering, pointer and focus in the running app. In main, find guests with `getType() === "webview"`.
