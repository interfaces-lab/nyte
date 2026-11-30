# @nyte-ai/ios

Nyte's iOS app controls a running Nyte host, the `nyte server` the desktop app runs on
your Mac. The app reaches it over Tailscale at the server's own tailnet address. The
host owns sessions, folders, model credentials, and tool execution. It keeps working
after the app closes.

The [remote access guide](../web/content/docs/remote-access.mdx) has the steps for
users. This README covers how the app works, how to build it, and how to publish it.

## Quick start

You need Xcode 27 with the iOS 27 SDK. Expo Go can't run this app. Select Xcode for
the current terminal without changing the system setting:

```sh
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
```

From the repository root, generate the native project (`ios/`) and install Pods:

```sh
pnpm install
pnpm --dir apps/ios native
```

Start Metro in one terminal. Then build and launch the app in the Simulator from
another terminal with the same `DEVELOPER_DIR`:

```sh
pnpm dev:ios
pnpm --dir apps/ios simulator
```

Connect a host from the welcome screen. For a connected iPhone, see
[Local builds](#local-builds).

## What it does

- The app saves several hosts and talks to one at a time. The host switcher at the
  top left changes it. Everything else targets the active host.
- The Inbox groups the active host's chats by project. Each project's + starts a new
  agent there. The bottom toolbar holds Settings, search, a project filter, and an
  eye that shows only agents that are working or waiting on you.
- In a conversation, replies stream in order. Tool and reasoning activity sits in
  compact rows that open native detail sheets. Stop has its own control and never
  replaces Send or the microphone.
- Long-press a message to copy it. While a message waits to run, the same sheet offers
  Edit and Remove. Queued messages also show Send Now.
- While a response runs, the composer offers Steer current response or Queue after
  response. These use the host's `steer` and `queue` deliveries. A queued message
  shows as Queued until the host starts it.
- The app stores text drafts in MMKV, keyed by host and session.
- In the composer, Return inserts a newline. The model and thinking controls stay
  visible above the input. The mic dictates on device. Type `@` to pick a file from
  the folder, or `/` to pick a command or skill. A file becomes `@<path> ` and a
  command becomes `/name `. A skill puts `Use the <name> skill.` at the head of the
  draft, matching the desktop composer. In a session, a draft holding only a command
  line runs that command on the host.
- You can attach up to three photos from the camera or a library grid. Markup bakes
  numbered points and drawn marks into a staged photo. Its comments travel as text
  beside it. Nothing uploads until you tap Send.
- The review page shows status, change totals, and the agent summary. The purple
  Merge button in a finished chat's header sends a merge instruction to the host agent. There is no merge, pull request, or
  deploy API. Changed Files switches between Agent edits, On Mac, and Uncommitted.
  Long patches show their first 400 lines until you ask for the rest.
- A canvas from a session opens on its own screen in a web view.
- Working and waiting sessions mirror to a Lock Screen Live Activity and the Dynamic
  Island.
- Settings holds the saved hosts, the model, thinking level and delivery new agents
  start with, appearance, message font, the active host's projects, and Forget.
- A chat lists its subagents in its ••• menu. Subagents that are working or waiting on
  you also show above the composer. Each opens its own chat.

The app never reports a send as done before the host accepts it.

## Connecting a host

Remote access is Tailscale only. On the Mac, turn on Serve over Tailscale in Nyte's
Settings › Server. The server then joins the tailnet as its own device and serves its
API on `https://<node>.<tailnet>.ts.net`. This iPhone joins the same tailnet with the
Tailscale app.

Tap Connect with Tailscale. Enter the Mac's Remote Address, paste a pairing link, or
tap Scan QR code. The app accepts:

- a bare address, such as `my-mac.tail1234.ts.net`, which it reads as HTTPS
- an `https://` address
- a pairing link, `nyte://connect?url=<address>`, which may carry other query
  parameters that the app ignores

A scanned code must be an address or a pairing link, never bare text. The app sends
no token and holds no account. The server admits this iPhone by its tailnet identity,
owner-only unless the Mac turns off Restrict to your account.

The connect form checks the host before it saves anything. You can cancel each
attempt. When the app resumes a saved host that doesn't answer within ten seconds,
it reports No answer. Each failure says what happened and what to do next. It keeps
an unreachable address, a host that refuses this iPhone, a version mismatch, and a
server that isn't Nyte apart. Retry appears only where the same details could still
work. To change the wording, edit
[`src/computers/connect-copy.ts`](src/computers/connect-copy.ts).

### Address policy

Every address must be HTTPS. For development and the Simulator, plain HTTP is allowed
only to the loopback addresses `localhost`, `127.0.0.0/8`, and `[::1]`. The app
refuses LAN, `.local`, and Tailscale addresses over plain HTTP.

`parseConnection` enforces this policy, and App Transport Security backs it up. Only
the development variant sets `NSAllowsArbitraryLoads` in `app.config.ts`. Preview and
production builds refuse plain HTTP natively.

The app saves the host's name and address in the Keychain. Never put provider
credentials or deployment secrets in the bundle.

### Folders

The folder menu lists the host's available workspaces. The choice belongs to this
phone and host. The app has no screen for adding folders.

The first message in a new chat starts the session on the host. Before sending, the
app writes the whole start to MMKV with the request id, folder, name, model, thinking
level, and message. A retry or relaunch sends that record unchanged. Changing the
folder afterwards sends nothing. The waiting start keeps its original folder. The app
refuses a second start until you open or edit the waiting one, so one message can't
create two chats.

## Builds and variants

`app.json` holds what every build shares. [`app.config.ts`](app.config.ts) layers
three variants on top, chosen by `APP_VARIANT`:

| `APP_VARIANT` | Name | Bundle identifier | Scheme | APNs | Runtime version |
| --- | --- | --- | --- | --- | --- |
| `development` | Nyte Dev | `dev.nyte.ios.dev` | `nyte-dev` | `development` | `appVersion` |
| `preview` | Nyte Preview | `dev.nyte.ios.preview` | `nyte-preview` | `production` | `fingerprint` |
| unset or `production` | Nyte | `dev.nyte.ios` | `nyte` | `production` | `fingerprint` |

The identifiers differ so the three install side by side. An unset variant resolves
to production, so a release can't get it wrong by omission. Each variant's Live
Activity app group is `group.<bundle identifier>`, so one variant can't read
another's activity state. The Live Activity opens the variant's own scheme.

The fingerprint policy hashes native dependencies, config plugins, and patches, so an
update reaches only a binary that can run it. A JavaScript-only diff doesn't prove
native compatibility. A new native module, such as the photo access module, needs a
new binary. An over-the-air update can't add it. Development keeps `appVersion`,
because a dev client loads local bundles anyway.

Inspect a resolved config before you build:

```sh
APP_VARIANT=preview pnpm --dir apps/ios exec expo config --json
```

EAS profiles live in [`eas.json`](eas.json). Each sets `APP_VARIANT`, its EAS
environment, and the update channel of the same name:

```sh
pnpm --dir apps/ios eas:dev         # simulator dev client, internal
pnpm --dir apps/ios eas:preview     # internal distribution
pnpm --dir apps/ios eas:production  # App Store and TestFlight, build number auto-increments
pnpm --dir apps/ios eas:submit      # upload the production build
```

The EAS project is `@nameisdaniel/nyte-ios`, id `5f78a9e7-057f-490e-ae2a-1dcdb12827d9`,
stored in `app.json` under `extra.eas.projectId`. Updates come from
`https://u.expo.dev/<project id>`. `eas.json` sets `appVersionSource: "remote"`, so
EAS keeps the build number. `submit` targets App Store Connect app `6813219821`.
Submission only uploads a build. TestFlight, App Review, and release are separate
steps in App Store Connect.

`eas init` writes the whole resolved config back to `app.json`. That includes the
Live Activity extension Voltra generated for whichever variant resolved at the time.
Voltra appends rather than replaces, so `app.config.ts` drops the generated
`extra.eas.build` block before the plugin runs again. Otherwise a non-production
build would get a second extension holding the production bundle identifier.

The repository's release workflow has no iOS job, so a release tag doesn't build or
submit the app. Run the commands above to build and submit.

### Preview updates

A JavaScript-only change reaches an installed preview build without a new build:

```sh
pnpm --dir apps/ios update:preview                          # message: the last commit's subject
MESSAGE="Fix composer focus" pnpm --dir apps/ios update:preview
```

It builds the canvas bundle, bundles the preview variant locally and publishes it to
the `preview` channel. A preview launch waits up to 5 seconds for a new update, so
quitting and reopening the app once shows it.

An update reaches only builds with the same fingerprint. `fingerprint.config.cjs`
leaves `package.json` scripts out of it, so editing a script doesn't strand installed
builds. A native change does: a new or removed native module, a config plugin, or a
change to `app.config.ts`. After one, run `eas:preview` again. To see why an update
doesn't apply, compare the installed build with the tree:

```sh
APP_VARIANT=preview eas fingerprint:compare --build-id <build id>
```

### APNs environment

`@use-voltra/ios-client` writes `aps-environment: development` whenever its push
support is on. Device tokens are scoped to that environment. The other environment
rejects them with no error the app can see. A TestFlight build carrying the sandbox
entitlement would never receive pushes.
[`plugins/with-aps-environment.cjs`](plugins/with-aps-environment.cjs) runs after it
and writes the value the variant needs. Keep it last in the plugin list.

Push is enabled only at the entitlement level. Nothing sends Live Activity pushes.
`useWorkLiveActivitySync` drives `start`, `update`, and `end` from the app. The Lock
Screen activity stops updating once iOS suspends the app. Moving updates to APNs needs
a sender with an Apple push key. That sender belongs on the host.

## Source layout

Start in `src/app/_layout.tsx` for startup, providers, the connection gate, and the
root stack. `index` is the Inbox for the active host. `new`, `chat/[id]`,
`changes/[id]`, `review/[id]`, and `canvas/[id]` are pushed screens. `settings` is a
sheet. `annotate` is a full-screen modal. There is no tab bar. Route files only parse params and render the owning
feature's screen.

| Location | Owns |
| --- | --- |
| `src/app/` | Expo Router routes, the root layout, thin route files, and the runtime polyfills |
| `src/computers/` | Welcome screen, connect form, pairing scanner, host sheets, address and pairing-link policy, the saved hosts and which one is active, live host stores, and the gate's host context |
| `src/inbox/` | The Inbox: host switcher, project groups, session rows, search, filters and the session list |
| `src/chat/` | Conversation screen, transcript projection, messages, Markdown, tool sheets, canvases, and view helpers |
| `src/composer/` | Composer, the New Agent screen, drafts, dictation, completions, attachments, model and thinking controls, and folder starts |
| `src/answers/` | Answering a question the agent asked |
| `src/changes/` | Changed files, the review page, the review strip, and the merge request |
| `src/activity/` | The Voltra Live Activity, synced from working and waiting sessions |
| `src/settings/` | Settings sheet, saved hosts, and the device's display preferences |
| `src/annotate/` | Photo markup with numbered points, drawn marks, and comments |
| `src/media/` | Photo picking, recent photos, local JPEG preparation, annotation notes, and the attachment thumbnail |
| `src/development/` | Developer menu shortcuts |
| `src/ui/` | Theme tokens, shared glass buttons, groups, toasts, skeletons, and empty states |
| `modules/nyte-photo-access/` | Local Expo module for the limited-library picker |
| `plugins/` | Source-controlled Expo native configuration |
| `scripts/` | Completion icon sync |
| `test/` | Behavior checks without native modules |

The main transcript and composer files:

| File | Owns |
| --- | --- |
| `src/chat/transcript-rows.ts` | Ordered transcript rows from the head's view. A message keeps its row object while the message is unchanged. |
| `src/chat/messages.tsx` | Message bubbles, delivery labels, and the message action sheet |
| `src/chat/tool-activity-sheet.tsx` | Tool and reasoning detail sheets |
| `src/chat/markdown.tsx` | Native Markdown sized to its container |
| `src/composer/composer.tsx` | Draft, delivery, input, attachments, model, and thinking |
| `src/composer/drafts.ts` | Text draft storage |
| `src/chat/remote-chat.ts` | Sending, steering, withdrawing, stopping, and model changes for one session |
| `src/chat/message-scroller.tsx` | Keyboard coordination and anchoring on the exact sent message |
| `src/composer/workspace-start.ts` | Folder choice and the durable start record |

`src/settings/preferences.ts` keeps this phone's display settings in one MMKV
instance. They describe the phone, not the host, so they never travel over the wire.
MMKV reads synchronously, so the first paint has the stored value. Each setting is
one list of value-and-label choices whose first entry is the default. Appearance
stores the argument `Appearance.setColorScheme` takes, including `unspecified` for
the system setting.

Keep a feature's state and components together. Add a shared UI component only when
several features use it. Imports point at the owning file, and there are no barrels.

## How it talks to the host

Provider execution and storage stay on the host. The app reads the host through
`@nyte-ai/sdk`. Requests go over the SDK's HTTP connection. One live host connection
per host holds every live store. The app opens it with `openHost` over React Native's
WebSocket:

- a chat's head store, drawn through `headView` with
  streamed text and unsent sends laid over it
- the session list store

The screens that read a store share it. The SDK reconnects and resumes the stores on
its own. The app shows the connection's health and a stale store's "Updated" time as
separate states.

Each send goes to the SDK's request journal, which the app stores in MMKV per route.
The journal holds the message until the host answers and retries it while the host
is unreachable. The transcript shows the message from the moment the journal holds
it, labelled Sending, Retrying, Queued, or Adding to this response.

Session status and tool titles come from `@nyte-ai/plugin/client/presentation`. The
app draws what the host already decided instead of deriving it again. The model menu
lists what `models.list()` returns. Choosing a model or thinking level calls
`configure` on the session's head.

The app resizes each photo and re-encodes it as a JPEG of at most 230 KiB of base64.
That fits the host's default request budget. A photo that stays too large after the
smallest size is refused with a message. The app asks for camera access when you open
the camera. The Simulator has no camera, so test attachments with its photo library.
Dictation uses `expo-speech-recognition` and stops when the composer's screen loses
focus.

### Known gaps

- The Inbox mounts every loaded session in one `ScrollView`.
- Photo drafts live only in the mounted composer.
- Nothing sends Live Activity pushes. See [APNs environment](#apns-environment).

## Design

The interface reads like a messaging app. It has a light gray inbox with white status
cards and inset separators. Conversations use blue outgoing and gray incoming bubbles
with larger message text, plus compact activity summaries that open native sheets.

- Header actions use one native glass button, with no second ring around an icon or
  profile photo. Page and action icons use the shared 22pt size. Settings and profile
  row icons stay bare in a 28pt column, with 44pt touch targets. Selected cards use a
  border, not a checkmark.
- Shared content buttons use SwiftUI for full-width, labeled, and icon actions. Their
  semantic text styles grow with Dynamic Type. Busy actions are disabled for touch
  and VoiceOver. Native navigation owns title sizing and reports the header height
  that insets the transcript. Model and connection sheets allow swipe dismissal. The
  model picker reads its own sheet's safe area.
- The composer is one elevated glass capsule over a transparent dock. It uses
  `expo-glass-effect`, which wraps Apple's `UIGlassEffect`. The native input grows to
  six lines before it scrolls and follows Dynamic Type. Attachment, send, and mic
  controls stay at the capsule edges. Stop sits above it during a response. The input
  and the glass follow the app's light or dark appearance.
- The model, thinking level and what a message does while the agent works (steer or
  queue) are settings, not composer controls. A chat's ••• menu changes its model.
- The attachment menu ports [expo-morphing-menu](https://github.com/rit3zh/expo-morphing-menu)
  as one interaction. The composer card itself grows into the menu, then into a photo
  grid or the camera. An added photo flies into the measured composer thumbnail.
  Holding + fans recent photos into a tray, ported from
  [expo-composer-hold-menu](https://github.com/rit3zh/expo-composer-hold-menu). It keeps Nyte's controlled draft, camera, staging, and annotation. The
  license and source revision are in [NOTICE.md](NOTICE.md).
- The `@` and `/` menus use native glass and the desktop's command, skill, file, and
  folder glyphs. A virtualized list fits above the composer and keyboard. They use 4pt
  gaps and 44pt minimum touch targets. Moving the caret through a completed file
  reference doesn't reopen search.
- The welcome screen shows Nyte's mark in the text color.

React Strict DOM supplies the StyleX-compatible `css` API for native layout. Colors
come from the shared roles in `packages/ui` through `@nyte-ai/ui/platform-colors`.
`pnpm --dir packages/ui check:tokens` rejects stale native output. The app follows the
system appearance by default. A Settings override goes through
`Appearance.setColorScheme`, so React Native, React Strict DOM, navigation, and native
controls switch together.

Legend List virtualizes messages. Keyboard Controller coordinates the composer and
list insets. Enriched Markdown renders replies natively, respects Reduce Motion, and
highlights code with the shared content roles. While a reply streams, `remend` closes
dangling inline markers. Code highlighting waits for the closing fence. Host failures
for rename, pin, delete, or opening a link appear as toasts. Loading lists draw
skeleton rows.

### References

| Source | Used for |
| --- | --- |
| [Cursor for iOS 1.13.0](https://apps.apple.com/us/app/cursor/id6767085653) | Compact bottom input layout observed in the official App Store screenshots, implemented with Nyte's native input and glass components. |
| [rit3zh/expo-morphing-menu](https://github.com/rit3zh/expo-morphing-menu) at `0aca4280254850ad065987bb8641ba69ae8ac891`, MIT | Ported attachment menu, morph geometry, photo selection, thumbnail entry and removal, and photo flight. See [NOTICE.md](NOTICE.md). |
| [rit3zh/expo-composer-hold-menu](https://github.com/rit3zh/expo-composer-hold-menu) at `d3c3dd96dffb8cf79a2d406688630e04747f2a9a`, MIT | Holding + fans recent photos into a tray. Ported tile metrics, springs and dock timing. See [NOTICE.md](NOTICE.md). |
| [Margelo's AI chat demo](https://github.com/margelo/ai-chat-demo) at `6280b1f0f6d53d557b160481185e7bdfa7385cb6` | Chat and keyboard behavior. It has no license file, so none of its source is copied. The app reimplements the patterns with published libraries. Its provider connections, embedded keys, and fake history are not used. |
| Mehdi Davoodi's MIT ChatGPT model-selector demo (`@mehdi_made`) | Thinking gauge geometry and springs |
| [Reacticx](https://github.com/rit3zh/reacticx) at `58479704f1f831913970aa5e78e3691bcb9fa3f7` | Toast and shimmer patterns, reimplemented on Reanimated and Gesture Handler |
| [T3's composer layout](https://github.com/pingdotgg/t3code/blob/68c2277f500bbbb299396bcdcd0aec60dcb5db9d/apps/web/src/components/chat/ChatComposer.tsx#L5925) and [mobile thread feed](https://github.com/pingdotgg/t3code/blob/0c5771d60a8ef2db34dfbbc142f7524badc829e0/apps/mobile/src/features/threads/ThreadFeed.tsx) | The 768pt chat width, compact gutters, and `chat/conversation-layout.ts` measuring one content column and handing rows explicit widths |
| [T3's native header items](https://github.com/pingdotgg/t3code/blob/8657eecb28bc8c767510cc6b9d852b628047c604/apps/mobile/src/features/layout/native-glass-header-items.ts) and [native layout metrics](https://github.com/pingdotgg/t3code/blob/8657eecb28bc8c767510cc6b9d852b628047c604/apps/mobile/src/native/native-layout-metrics.tsx), MIT | Native controls own their glass and screen geometry. Nyte uses Expo Router's measured header and sheet-local safe areas. No T3 source is copied. |
| [Margelo React Native skills](https://github.com/margelo/react-native-skills), [Vercel React Native skills](https://github.com/vercel-labs/agent-skills/tree/main/skills/react-native-skills), [Expo skills](https://github.com/expo/skills) | MMKV, VisionCamera v5, list item types, native UI, routing, and animation guidance |
| [Bluesky's source organization](https://github.com/bluesky-social/social-app/tree/main/src) | Separating startup, screens, and feature components. None of its code or styling is copied. |

## Package choices

| Package | Responsibility |
| --- | --- |
| `expo` 58, React 19.3, React Native 0.88.1 | Native build and runtime |
| `expo-router`, `react-native-screens` | File routes, native stack, sheets, header search, deep links |
| `expo-updates` | Over-the-air updates on fingerprint runtimes |
| `@nyte-ai/sdk`, `@nyte-ai/schema` | Host connection, live stores, request journal, and typed records |
| `@nyte-ai/plugin` | Shared session and tool presentation, and the canvas protocol |
| `@nyte-ai/canvas`, `react-native-webview` | The canvas shell and the web view that draws it |
| `@expo/ui` 58 | SwiftUI glass buttons, menus, and bottom sheets |
| `expo-glass-effect` | Glass composer and menus, through `GlassView` directly. The app needs iOS 26, so glass is always there |
| `react-strict-dom`, `@nyte-ai/ui/platform-colors` | StyleX-compatible native layout and shared Nyte colors |
| `@legendapp/list` | Virtualized transcript and sent-message anchoring |
| `react-native-keyboard-controller` | Native keyboard coordination |
| `react-native-enriched-markdown`, `remend` | Native Markdown and repair of incomplete streamed Markdown |
| `@use-voltra/ios`, `@use-voltra/ios-client` | Live Activity and Dynamic Island |
| `expo-speech-recognition` | On-device dictation and mic level |
| `react-native-vision-camera` 5, `react-native-nitro-modules`, `react-native-nitro-image` | Photo capture and QR scanning |
| `expo-media-library`, `expo-image-manipulator` | Library photos and local JPEG resizing |
| `react-native-svg`, `react-native-view-shot` | Markup strokes and baking annotated photos |
| `react-native-mmkv` 4 | Drafts, the request journal, folder starts, and display preferences |
| `expo-secure-store`, `expo-crypto` | The saved host, and random ids |
| `react-native-reanimated`, `react-native-worklets`, `react-native-gesture-handler` | Morphs, the thinking control, and the keyboard |
| `expo-symbols`, `expo-clipboard` | SF Symbols and message copy |
| `@tanstack/react-query` | Host reads per connection |
| `typebox` | Parsing stored records at their boundary |

React DOM stays a peer of React Strict DOM. Metro uses `expo/metro-config` wrapped
with Reanimated's Metro config for clearer error stacks.

## Development

```sh
pnpm --dir apps/ios typecheck
pnpm --dir apps/ios test
pnpm --dir apps/ios export
```

`test` runs without native modules. It covers address and pairing-code policy, the
saved-connection store's ordering, rollback, and restore policy, the request journal,
transcript rows, and the canvas bridge. `export` writes a
production Hermes bundle for iOS to `build/export` without a dev server. `dev`,
`export`, and `typecheck` build `@nyte-ai/canvas` first with `canvas:build`.

Read [AGENTS.md](AGENTS.md) before changing the app.

### Local builds

`dev`, `simulator`, `device` and `native` select the development variant from
[Builds and variants](#builds-and-variants). The Debug build includes `expo-dev-client`,
so local testing needs Xcode and Metro but no EAS build. Only the development variant
registers Expo's generated scheme. A Metro QR code opens Nyte Dev even when other
variants are installed.

To run on a connected iPhone, enable Developer Mode on the phone, then run:

```sh
pnpm --dir apps/ios device
```

Pick your Apple team when Xcode asks. Real-device signing needs your own Apple team.

To install the preview app instead, with its code bundled so Metro needn't run:

```sh
DEVICE="<iPhone name or UDID>" pnpm --dir apps/ios device:preview
```

It works over a cable or Wi-Fi. `xcrun devicectl list devices` lists the names. Xcode signs
with the team in `app.json` and creates the profiles itself, so it needs that team's Apple
account under Xcode › Settings › Accounts. The installed app follows the `preview` update
channel, so `update:preview` reaches it.

TestFlight and App Store builds go through EAS, which generates `ios/` itself. To try
the production variant locally, run
`APP_VARIANT=production pnpm exec expo prebuild --platform ios` from this package.
Then run `APP_VARIANT=production pnpm exec expo run:ios --configuration Release`. Run
`native` afterwards to go back to the development variant. Git ignores `build/`,
`ios/`, and `dist/`.

Expo Go can't run this app. Native Markdown, SF Symbols, MMKV, VisionCamera, speech
recognition, Live Activities, and the photo access module all need a development or
Release build. Run `native` again after you change native dependencies, config
plugins, or anything under `modules/`. It deletes `ios/` and generates it from
scratch, Pods included.

Expo generates the native Xcode project from `app.json` and `app.config.ts`. Change
the app config, not the generated files.

Simulator pairing needs ad hoc signing. A build with `CODE_SIGNING_ALLOWED=NO`
compiles but can't save the host in the Keychain. Use Expo's iOS command, or set
`CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=-`.

If CocoaPods picks an SDK from mismatched Command Line Tools, use the selected
Xcode's SDK:

```sh
SDKROOT="$(xcrun --sdk macosx --show-sdk-path)" pnpm --dir apps/ios native
```

### Native notes

| Piece | Why it is there |
| --- | --- |
| `modules/nyte-photo-access` | A local Expo module that presents the limited-library picker and resolves when it closes. The installed Expo API has no such callback. Autolinking picks it up from `modules/`, and no shared dependency is patched. |
| `expo-media-library` with `preventAutomaticLimitedAccessAlert` | The photo panel has its own access control, so iOS's automatic limited-access reminder is off. The app asks for photo permission only after an explicit Photos action. |
| MMKV | A Nitro module. It ships Nitrogen output built against `react-native-nitro-modules` 0.35, behind the 0.37 that VisionCamera and Nitro Image use here. Check the Pods build after you upgrade either side. |
| Home-screen icon | `../desktop/build/icon-ios.png`, the desktop artwork on a square plate. The Dock-padded desktop PNG shows a white strip under iOS's mask. |

### Completion icons

The `@` and `/` menus draw the desktop's file, folder, command, and skill glyphs.
`pnpm icons:sync` renders them into `build/completion-icons.json` from the same icon
set `packages/ui` uses. That set is Central Icons when installed, which needs
`CENTRAL_LICENSE_KEY`, and Lucide otherwise. `typecheck` runs `icons:sync` first, and
`metro.config.cjs` runs the sync script. The file exists before TypeScript or Metro
reads it. No web rendering code enters the app bundle.

### Development shortcuts

In a development build, open Expo's developer menu with the floating gear or a
shake. Nyte adds shortcuts for the Inbox, Settings, a conversation, review, and
changed files. Conversation shortcuts use the open session or the host's most recent
one, so connect a host first. The menu also has Live Activity previews for working
and needs input, with their own activity identity and a stop control. They use
sample data and start no host task. See Expo's
[custom developer menu items](https://docs.expo.dev/versions/latest/sdk/dev-menu/#extending-the-dev-menu).

### Device checks

The automated checks don't cover a signed native build, Tailscale, real camera
capture, microphone recognition, or device performance. Before you rely on a build,
check these on a device:

- Send several lines, keep typing while a send is pending, and retry a failed send.
- Queue a follow-up while tools run, then watch the queued bubble land.
- Scroll up during streaming, open tool details, close them, and return to the
  latest message.
- Read long Markdown and shell output with larger text in both appearances.
- Leave a draft, return to it, then switch host and confirm drafts stay separate.
- Dictate, attach and mark up a photo, answer a waiting question, Stop, and review
  files.
