# Design

Nyte in Elyx. Nothing here ships: no build, deploy, lint or format reads this folder, and it is not a pnpm workspace package. Open the repository in Elyx to see every project, or run `elyx diagnostics` from the root to check them all.

| Folder | Holds | Source of truth |
| --- | --- | --- |
| `nds/` | NDS: tokens, controls, a board per component, foundations and guidelines | `packages/ui` and the docs site's examples |
| `desktop/` | Desktop redesign | The boards |
| `mobile/ios/` | iOS app | The boards |
| `shipped/desktop/` | Desktop as it ships, drawn by its own renderer | `apps/desktop` |
| `coverage/` | Every surface and action in both apps, and which layer draws each | The apps' source |

## Rules

- Existing screens in `desktop/` and `mobile/ios/` hold redesign decisions. Porting adds files beside them and never edits them.
- Draw a desktop control with the shipped component. Take one from `nds/components/controls.tsx`, or add it to a kit.
- Take icons from Central Icons and file icons from `FileTypeIcon`. Do not copy SVGs in: Central Icons are licensed, and this repository is public.
- Files that start with "Written by kit/" are generated. Change their source and run the kit's `build.sh`.
- A port shows what ships, including its flaws. Note a flaw in the layer's `doc`, and fix it in a redesign.

## Setup

Kits compile the app's own code for Elyx. Their output is ignored by git, so build it after a clone and after changing the code it draws:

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

`elyx` is in `/Applications/Elyx.app/Contents/Resources/bin` when it is not on your `PATH`.

## Desktop scenes

`shipped/desktop/kit` runs the shipped renderer in headless Chromium against a sample server, brings it to a state, and keeps the markup for Elyx. A scene in `kit/scenes/*.mjs` is sample data, the clicks that reach a state, and where each action's control is:

```js
{
  ...base,                                   // the usual server and Mac bridge, from sample.mjs
  name: "chat-row-menu",                     // unique; the layer's name
  surface: "desktop-shell/Chat row menu",    // its section in coverage/
  doc: "Right click on a chat.",             // optional: what the board can't show
  server: withServer({ watch: {}, call: {} }), // answers that differ
  steps: (page) => page.getByText("Benchmark cold start").click({ button: "right" }),
  actions: {
    "chat-menu.pin": (page) => page.getByRole("menuitem", { name: "Pin Chat" }),
    "chat-row.next": null,                   // a shortcut or gesture with no control
  },
}
```

- `node capture.mjs <file or scene> --verbose --shots <folder>` captures some scenes, prints each server call that had no answer, and saves screenshots. An action whose control isn't drawn is an error.
- `node boards.mjs <file>` writes those boards. With no file it rewrites all of them, and connects each control to the surface the inventory says it opens.
- A surface's first scene stands for it in connections, so put its usual state first and give each other state a scene of its own.
- `markup` in place of a page draws what macOS draws, such as the menu bar, with the app's styles.
- `pictures` lists selectors to keep as images, such as a terminal's canvas.
- `serve` answers requests outside the socket, such as attachments. It gets the request, and null leaves it waiting.

## Coverage

Each surface in `coverage/*.md` lists its states and actions, and each action has an ID. The layer that draws a surface claims it:

```elyx
meta: {surface: "desktop-shell/Chat row menu", actions: "chat-menu.rename chat-menu.pin"}
```

`node design/coverage/check.mjs` reports what is not drawn yet, and fails on a claim that names nothing. Add `--missing` to list each surface.

## Plan

1. NDS: tokens in both appearances, every component, foundations, guidelines. Done.
2. Boundary: Vercel, EAS, knip, oxlint and oxfmt skip `design/`. Done.
3. Inventory of both apps. Done.
4. Desktop surfaces in `shipped/desktop/`: shell, chat, workbench, settings.
5. iOS surfaces in `mobile/ios/screens/`, built on the components already there: chat first, then what home and settings lack.
6. Connections from each control to the surface it opens, taken from the inventory, and an overview board per app.
