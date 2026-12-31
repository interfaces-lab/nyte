# Design

Nyte in Elyx. Nothing here ships: no build, deploy, lint or format reads this folder, and it is not a pnpm workspace package. Open this folder in Elyx to see every project, or run `elyx diagnostics` from this folder to check them all.

| Folder | Holds | Source of truth |
| --- | --- | --- |
| `nds/` | NDS: tokens, the boards that show them, and the controls to place on a screen | `packages/ui` |
| `brand/` | The mark, the working moon, the ring and the moon icon: what each means, how to draw it, and every place that does. The proposed brand page for nyte.sh | The boards, and `apps/web` for the site's parts |
| `usage/` | Settings > Usage redesign: the page, every limit state, and light and heavy use | The boards |
| `code/` | Parameter changes and moving a declaration to a file in Nyte Code | The boards |
| [`desktop/`](desktop/screens/sidebar.elyx) | Current desktop sidebar, including its menus and width limits | `apps/desktop/src/renderer` |
| `mobile/ios/` | iOS redesign: every screen of the app in the new design | The boards |
| `coverage/` | Inventory of desktop and iOS surfaces and actions | The apps' source |
| [`prototypes/lab/`](prototypes/lab/screens/lab.elyx) | Lab, Projects, Review Panel and Sidebar Spacing and Motion | The boards |
| `prototypes/onboarding/` | Prototype of first run: the chosen design, and the directions explored before it | The boards |

## Review

Git tracks what people write. The boards in `nds/foundations/` are written by its kit and ignored, so a change to them shows in its source:

| To review | Read | Look at |
| --- | --- | --- |
| An NDS component | `packages/ui/src/<component>.doc.ts` and the docs site's examples | `nyte.sh/design`. It has no board here |
| An NDS token | `nds/tokens/*.elyx`, which is generated but tracked | `nds/foundations/` |
| An iOS screen | Its board | The same file |
| What is missing | `node design/coverage/check.mjs --missing` | |

## Rules

- The iOS redesign lives in `mobile/ios/`. The last boards of the shipped chat are in commit `849652f04d`.
- Draw a desktop control with the shipped component. Take one from `nds/components/controls.tsx`, or add it to `nds/kit/primitives.tsx`. Elyx can't import `packages/ui/src` directly, since it doesn't run the StyleX compiler.
- Use NDS roles for colours and OKLCH for literals. Rebuild generated palettes from CSS. Normalizing those palettes in Elyx clips colours outside the project gamut.
- Build screens from editable Elyx layers and components. Never use screenshots, PNGs or captured app markup as screens or backgrounds. Keep exported renders out of the project.
- Review shipped screens in the app. A component's variants, examples and rules belong on the docs site.
- Take icons from Central Icons and file icons from `FileTypeIcon`. Do not copy SVGs in: Central Icons are licensed, and this repository is public.

## Setup

Build NDS first, then resolve the onboarding theme colours against its stylesheet. `elyx` is in `/Applications/Elyx.app/Contents/Resources/bin` when it is not on your `PATH`.

```sh
design/nds/kit/build.sh
design/prototypes/onboarding/kit/build.sh
```

Run `node --test design/coverage/check.test.mjs design/nds/kit/*.test.mjs design/prototypes/lab/screens.test.mjs` to check coverage parsing, a clean build, the toggle icons and Lab layout.

The iOS boards need their glyphs, which can't be redistributed and so are ignored by git too. From `design/mobile/ios`, on a Mac:

```sh
pnpm --dir ../../../apps/ios icons:sync
node scripts/provider-icons.mjs
for script in scripts/*-symbols.swift; do swift "$script"; done
```

## Desktop sidebar

[Current sidebar](desktop/screens/sidebar.elyx) follows the Mac desktop with reduced transparency at an 800 px window height. The four rows cover list modes, filtering, row actions and width limits. Switch appearance for dark mode. [Sidebar Spacing and Motion](prototypes/lab/screens/sidebar.elyx) is a separate 240 px experiment.

The board records three issues measured in Electron.

- [The header](../apps/desktop/src/renderer/chrome/titlebar.tsx) assumes a 93 px window inset. At 60% zoom the inset grows to 155 CSS px. The default 250 px sidebar clips Home completely and leaves 14 px of Status. At 200 px and normal zoom even the compact button loses 2 px. Choose the layout from the space left after the window controls and switch.
- [Chat rows](../apps/desktop/src/renderer/chrome/sidebar.stylex.ts) share one line between title and detail. With a long title, “Publish 0.5.0?” gets 34 px at the default width. Reserve space for the pending question first.
- [Folder headers](../apps/desktop/src/renderer/sidebar/lists.tsx) only expose Collapse Folder through right click. Give the label a keyboard-accessible disclosure action.

## Lab

Open [Lab](prototypes/lab/screens/lab.elyx) for the rail, inspector and 1280 × 800 stage. Edit a prototype on its own board.

- [Projects](prototypes/lab/screens/projects.elyx) follows a question from the group chat into a thread, the handoff timeline and the recap. [Project layouts](prototypes/lab/screens/project-layouts.elyx) compares the alternatives.
- [Review Panel](prototypes/lab/screens/review-panel.elyx) shows the same history, commits and working tree in Nyte and Nyte Code. The Mac layout reserves 93 px for the window controls. Choose `platform=web` for Lab's original inset.
- [Sidebar Spacing and Motion](prototypes/lab/screens/sidebar.elyx) shows the positions before and after pinning, folding, hiding and revealing the sidebar.

Switch appearance on any board. The NDS build supplies Nyte's Inter Variable font. [Lab text styles](prototypes/lab/components/type.elyx) pair each NDS size with its line height. Use `text-base` for 13 px controls, `text-lg` for 15 px messages and `text-sm` for 12 px metadata.

The boards open without the local `packages/lab` checkout. That checkout runs the interactions and motion.

## Onboarding prototype

`prototypes/onboarding/screens/sentence.elyx` holds the chosen first-run design. Clicking a pill reveals the rest of its line. The props of `components/sentence.tsx` control each state. `screens/explored/board.elyx` compares the alternatives.

`kit/story.mjs` supplies sample chats. `kit/looks.mjs` reads the desktop theme presets and NDS styles to generate Elyx tokens and the colours for code components. Use `@with-context(look=claude, appearance=dark)` to set a screen's theme.

## Brand

`brand/screens/signs.elyx` says which sign to draw: the mark for Nyte, the working moon for an agent at work, the ring for any other wait, and the moon icon for dark appearance. "Where each one is used" lists the places that draw the wrong one first. Update it when a place gains, loses or changes a sign.

`brand/screens/brand-page.elyx` proposes `nyte.sh/brand`: the signs shown to the public, the order to choose one in, and the files to download. It is drawn with the website's parts in `brand/components/site.elyx`, each copied from the `apps/web` component it names, and the website's tokens in `brand/tokens/site.elyx`, resolved at a 1440 px viewport. Change the site first, then the part. The downloads it shows don't exist yet. `brand/fonts` holds Geist and Geist Pixel Square, the site's display faces, since Elyx loads no font from outside a project.

`brand/components/signs.tsx` draws the mark and the moon from `packages/ui`. The two app icons in `brand/images` are 256 px copies of `apps/desktop/resources/icon.png` and `icon-day.png`, since Elyx reads no image from outside a project. Copy them again when the icon changes.

## Coverage

Each surface in `coverage/*.md` lists its actions by ID. Only `meta` on an Elyx layer counts toward coverage. An action with no surface uses the first surface named in its file.

```elyx
meta: {surface: "ios-chat/Chat options menu", actions: "chat-menu.rename chat-menu.pin"}
```

`node design/coverage/check.mjs` reports how many surfaces and actions the boards cover. It fails if a layer names an unknown surface or action. Use `--missing` to list uncovered actions.

## Left to do

- An overview board for iOS.
