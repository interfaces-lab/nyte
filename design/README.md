# Design

Nyte in Elyx. Nothing here ships: no build, deploy, lint or format reads this folder, and it is not a pnpm workspace package. Open the repository in Elyx to see every project, or run `elyx diagnostics` from the root to check them all.

| Folder | Holds | Source of truth |
| --- | --- | --- |
| `nds/` | NDS: tokens, controls, a board per component, foundations and guidelines | `packages/ui` and the docs site's examples |
| `desktop/` | Desktop redesign | The boards |
| `mobile/ios/` | iOS app | The boards |
| `shipped/desktop/` | Desktop as it ships, drawn by its own renderer | `apps/desktop` and `kit/scenes` |
| `coverage/` | Every surface and action in both apps, and which layer draws each | The apps' source |

## Review

Git tracks what people write. The boards in `nds/` and `shipped/desktop/` are written by their kits and ignored, so a change to them shows in its source:

| To review | Read | Look at |
| --- | --- | --- |
| A desktop state | Its scene in `shipped/desktop/kit/scenes/<area>-*.mjs` | `shipped/desktop/screens/<area>/<surface>.elyx` |
| An NDS component | `packages/ui/src/<component>.doc.ts` and the docs site's examples | `nds/boards/<component>.elyx` |
| An NDS token | `nds/tokens/*.elyx`, which is generated but tracked | `nds/foundations/` |
| An iOS screen | Its board | The same file |
| What is missing | `node design/coverage/check.mjs --missing` | |

## Rules

- Existing screens in `desktop/` and `mobile/ios/` hold redesign decisions. Porting adds files beside them and never edits them.
- Draw a desktop control with the shipped component. Take one from `nds/components/controls.tsx`, or add it to a kit.
- Take icons from Central Icons and file icons from `FileTypeIcon`. Do not copy SVGs in: Central Icons are licensed, and this repository is public.
- A port shows what ships, including its flaws. Note a flaw in the layer's `doc`, and fix it in a redesign.

## Setup

Build the kits after a clone, and after changing the code they draw. The shipped desktop takes about half an hour. `elyx` is in `/Applications/Elyx.app/Contents/Resources/bin` when it is not on your `PATH`.

```sh
design/nds/kit/build.sh
design/shipped/desktop/kit/build.sh
design/desktop/kit/build.sh
```

The iOS boards need their glyphs, which can't be redistributed and so are ignored by git too. From `design/mobile/ios`, on a Mac:

```sh
pnpm --dir ../../../apps/ios icons:sync
swift scripts/sf-symbols.swift
swift scripts/composer-symbols.swift
swift scripts/transcript-symbols.swift
```

## Desktop scenes

The kit runs the shipped renderer in headless Chromium against a sample server, brings it to a state, and keeps the markup for Elyx. A scene is sample data, the clicks that reach a state, and where each action's control is:

```js
{
  ...base,                                     // the usual server and Mac bridge, from sample.mjs
  name: "chat-row-menu",                       // unique; the layer's name
  surface: "desktop-shell/Chat row menu",      // its section in coverage/
  doc: "Right click on a chat.",               // optional: what the board can't show
  server: withServer({ watch: {}, call: {} }), // answers that differ
  steps: (page) => page.getByText("Benchmark cold start").click({ button: "right" }),
  actions: {
    "chat-menu.pin": (page) => page.getByRole("menuitem", { name: "Pin Chat" }),
    "chat-row.next": null,                     // a shortcut or gesture with no control
  },
}
```

- `node capture.mjs <file or scene> --verbose --shots <folder>` captures some scenes, prints each server call that had no answer, and saves screenshots. An action whose control isn't drawn is an error.
- `node boards.mjs <file>` writes those boards. With no file it rewrites them all and links each control to the surface it opens.
- A surface's first scene is where links to it lead, so put its usual state first.
- `markup` draws what macOS draws, such as the menu bar. `pictures` lists selectors to keep as images, such as a terminal's canvas. `serve` answers requests outside the socket, and null leaves one waiting.

## Coverage

Each surface in `coverage/*.md` lists its states and actions by ID. A desktop scene claims them in `surface` and `actions`. An iOS layer claims them in `meta`, and a claim with no surface takes the first one its file names:

```elyx
meta: {surface: "ios-chat/Chat options menu", actions: "chat-menu.rename chat-menu.pin"}
```

`node design/coverage/check.mjs` counts what is drawn, and fails on a claim that names nothing.

## Left to do

- iOS home and settings: draw the surfaces `coverage/ios-home.md` lists.
- An overview board for each app, with its connections drawn.
