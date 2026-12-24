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
design/desktop/kit/build.sh
```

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
