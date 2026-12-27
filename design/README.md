# Design

Nyte in Elyx. Nothing here ships: no build, deploy, lint or format reads this folder, and it is not a pnpm workspace package. Open this folder in Elyx to see every project, or run `elyx diagnostics` from this folder to check them all.

| Folder | Holds | Source of truth |
| --- | --- | --- |
| `nds/` | NDS: tokens, the boards that show them, and the controls to place on a screen | `packages/ui` |
| `brand/` | The mark, the working moon, the ring and the moon icon: what each means, how to draw it, and every place that does. The proposed brand page for nyte.sh | The boards, and `apps/web` for the site's parts |
| `usage/` | Settings > Usage redesign: the page, every limit state, and light and heavy use | The boards |
| `mobile/ios/` | iOS redesign: every screen of the app in the new design | The boards |
| `coverage/` | Every surface and action in both apps, and which layer draws each | The apps' source |
| `prototypes/desktop/` | Prototype of a desktop redesign, drawn by the patched app | `prototypes/desktop/kit/redesign.patch` |
| `prototypes/onboarding/` | Prototype of first run: the chosen design, and the directions explored before it | The boards |
| `prototypes/capture/` | Not an Elyx project: the capturer, sample data and scenes the prototypes and `coverage/` read | `apps/desktop` |

A board in `prototypes/` is not the app. Its windows are captures of the app, or of a patched copy of it, from when its kit last ran.

## Review

Git tracks what people write. The boards in `nds/foundations/` are written by its kit and ignored, so a change to them shows in its source:

| To review | Read | Look at |
| --- | --- | --- |
| An NDS component | `packages/ui/src/<component>.doc.ts` and the docs site's examples | `nyte.sh/design`. It has no board here |
| An NDS token | `nds/tokens/*.elyx`, which is generated but tracked | `nds/foundations/` |
| An iOS screen | Its board | The same file |
| What is missing | `node design/coverage/check.mjs --missing` | |

## Rules

- `mobile/ios/` is the redesign, and every screen in it holds redesign decisions. The iOS chat as it ships is not drawn here: its last boards are in commit `849652f04d`. `prototypes/desktop/` holds them in its patch and `kit/scenes.mjs`, and its boards are generated.
- Draw a desktop control with the shipped component. Take one from `nds/components/controls.tsx`, or add it to `nds/kit/primitives.tsx`. Elyx can't import `packages/ui/src` directly, since it doesn't run the StyleX compiler.
- Don't draw what code already shows, or keep a capture of the app outside `prototypes/`. A component's variants, examples and rules belong on the docs site, and a shipped screen is the app itself.
- Take icons from Central Icons and file icons from `FileTypeIcon`. Do not copy SVGs in: Central Icons are licensed, and this repository is public.

## Setup

Build the kits after a clone, and after changing the code they draw. `elyx` is in `/Applications/Elyx.app/Contents/Resources/bin` when it is not on your `PATH`.

```sh
design/nds/kit/build.sh
design/prototypes/desktop/kit/build.sh
design/prototypes/onboarding/kit/build.sh
```

The iOS boards need their glyphs, which can't be redistributed and so are ignored by git too. From `design/mobile/ios`, on a Mac:

```sh
pnpm --dir ../../../apps/ios icons:sync
node scripts/provider-icons.mjs
for script in scripts/*-symbols.swift; do swift "$script"; done
```

## Prototype scenes

The redesign and onboarding kits run the app's renderer in headless Chromium against a sample server, bring it to a state, and keep the markup for Elyx. A scene is sample data, the clicks that reach a state, and where each action's control is:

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

- An action whose control is not drawn is an error.
- `markup` draws what macOS draws, such as the menu bar. `pictures` lists selectors to keep as images, such as a terminal's canvas. `serve` answers requests outside the socket, and null leaves one waiting.

## Desktop prototype

`prototypes/desktop/kit/redesign.patch` changes `apps/desktop`. The kit puts it on a copy of the last commit, so neither the app on disk nor unfinished work there matters, and captures the states in `kit/scenes.mjs` with `prototypes/capture`. A hunk that no longer fits the app stops the build.

To change the redesign, apply the patch in a worktree, edit the app there, and write the patch again from that worktree's root:

```sh
git add -N apps/desktop && git diff -- apps/desktop > <repository>/design/prototypes/desktop/kit/redesign.patch
```

### Changes as a review page

`prototypes/desktop/screens/changes-review.elyx` is a design that is not in the patch yet. `prototypes/desktop/kit/changes-review/scenes.mjs` holds its decisions: a scene is the patched app in a state, and `sketch.js` draws what the design adds into the page with the app's own parts. On the board, a frame's doc is the decision and where it stands, and the doc of the layer inside it is what building it takes. A row is a step of a review, and the last row is what was drawn and not taken.

```sh
node design/prototypes/desktop/kit/changes-review/board.mjs               # every scene, then the board
node design/prototypes/desktop/kit/changes-review/board.mjs comment-sent  # one scene
node design/prototypes/desktop/kit/changes-review/board.mjs --write       # the board, after changing only docs
```

## Onboarding prototype

`prototypes/onboarding/screens/sentence.elyx` is the design to build: setup as two short lines, where clicking a pill brings the rest of its line into focus. `components/sentence.tsx` draws them, and its props are the states. `screens/explored/` holds the directions not taken, `shipped.elyx` for what the app does today, and `board.elyx`, which compares them all.

The windows behind a design are the app, captured by `prototypes/onboarding/kit/capture.mjs` in the states `kit/scenes.mjs` lists. `kit/story.mjs` holds the sample chats every direction uses. `kit/looks.mjs` reads the app's five themes into `tokens/look.elyx`, and a screen wears one with `@with-context(look=claude, appearance=dark)`.

## Brand

`brand/screens/signs.elyx` says which sign to draw: the mark for Nyte, the working moon for an agent at work, the ring for any other wait, and the moon icon for dark appearance. "Where each one is used" lists the places that draw the wrong one first. Update it when a place gains, loses or changes a sign.

`brand/screens/brand-page.elyx` proposes `nyte.sh/brand`: the signs shown to the public, the order to choose one in, and the files to download. It is drawn with the website's parts in `brand/components/site.elyx`, each copied from the `apps/web` component it names, and the website's tokens in `brand/tokens/site.elyx`, resolved at a 1440 px viewport. Change the site first, then the part. The downloads it shows don't exist yet. `brand/fonts` holds Geist and Geist Pixel Square, the site's display faces, since Elyx loads no font from outside a project.

`brand/components/signs.tsx` draws the mark and the moon from `packages/ui`. The two app icons in `brand/images` are 256 px copies of `apps/desktop/resources/icon.png` and `icon-day.png`, since Elyx reads no image from outside a project. Copy them again when the icon changes.

## Coverage

Each surface in `coverage/*.md` lists its states and actions by ID. A desktop scene claims them in `surface` and `actions`. An iOS layer claims them in `meta`, and a claim with no surface takes the first one its file names:

```elyx
meta: {surface: "ios-chat/Chat options menu", actions: "chat-menu.rename chat-menu.pin"}
```

`node design/coverage/check.mjs` counts what is drawn, and fails on a claim that names nothing.

## Left to do

- An overview board for iOS.
