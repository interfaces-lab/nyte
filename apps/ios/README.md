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
- The app opens on Chats. The eye is on by default. Chats that need you appear
  above running work. Tap the eye for all chats, with pins first and recent
  days below. The filter next to it selects a folder in either view. Its
  separate Archived chats action opens the host's archive. Back restores
  the same folder and eye setting.
- Chats, Home, and Folders share the bottom tray. Home has a greeting and the
  same new-agent composer as Chats. Folders puts work awaiting a reply first,
  then shows failures, running work and recent folders. Open a folder to see
  its full path and chats. Unavailable folders cannot start a chat.
- A folder's Terminals row and a chat's ··· menu open their terminals, live from
  `terminals.watch`. New Terminal starts a shell in the folder, or the chat's folder,
  and opens it sized for the phone. Hold or swipe a terminal to stop it, rerun an
  exited shell or close it. A shell another device sized shows at that size until
  Type on this phone takes the size; Give back returns it. A job an agent started
  is read-only, with Stop; its report line in the chat opens it, and the
  terminals pill's Show Terminals opens the chat's list.
- Pull down from the top of a list or Home to search chats and commands. New
  Agent and Settings are the first two actions. A rightward swipe anywhere in
  the body of a primary screen opens the sidebar. The gear at its foot opens
  Settings. On a detail screen, the leading edge goes Back. Hold a chat to pin,
  rename or archive it.
- Tap the live status to see the run's steps. When the answer is complete, select
  text in the final reply and choose **View Activity**. Approvals, questions, stopped
  runs, failures, and runs without a reply keep a visible outcome in the chat.
- A question, a secret request or an approval waits as a card at the end of the chat,
  a subagent's included. Pick a question's options on the card, or type your own answer
  in the composer, which answers in place of a message until the question is gone. A
  secret goes into a secure field with how long the Mac keeps it.
- Stop asks the run to stop. One that hasn't stopped after 10 seconds reads Not
  responding, and the next Stop forces it. A run waiting out a provider error counts
  down to its next attempt, and a failed one offers what gets it going again.
- Long-press a message to copy it. While a message waits to run, the same sheet offers
  Edit and Remove. Queued messages also show Send Now.
- While a response runs, the composer offers Steer current response or Queue after
  response. These use the host's `steer` and `queue` deliveries. A queued message
  shows as Queued until the host starts it.
- The app stores text drafts in MMKV, keyed by host and session. New Agent's draft
  stays when you leave it.
- Sending from New Agent opens the chat at once, without a transition, with the message
  waiting as unsent until the host starts it. A start the host refuses puts the draft
  back on Home and says why in the chat.
- In the composer, Return inserts a newline. At rest, +, the left-aligned field, and the
  mic share one row. While composing, the model and thinking controls appear above
  that row. New Agent includes the project there. The model chip
  opens the model sheet. Its Model page lists the host's models; the chosen one sits in
  a pill with its effort, and tapping it slides to the Effort page, a segmented track
  you drag or tap. Choices apply at once. The mic dictates on device. Type `@` to pick a file from
  the folder, or `/` to pick a command or skill. A file becomes `@<path> ` and a
  command becomes `/name `. A skill puts `Use the <name> skill.` at the head of the
  draft, matching the desktop composer. In a session, a draft holding only a command
  line runs that command on the host.
- Tap + and a glass menu opens out of it, over the composer and the keyboard, with
  Camera, Photos, Files, and Paste when the clipboard holds an image, a video or a
  file. Camera and Photos grow the menu into the camera or a grid of recent photos and
  videos. A tapped photo goes straight into the message and the grid stays open for
  more; the Done button counts what the message holds. Files and Paste close the menu
  and hand over to iOS. Hold + to fan the four newest photos and videos out above the
  composer. The tray stays open after you lift your finger; tap one to add or remove
  it, and tap ×, swipe the row down or touch above it to put the tray away. A video's
  tile shows how long it runs.
- Files attaches any file, such as a PDF, a log or source code, as a chip beside the
  photos. A video becomes a chip with its poster frame and its length. A message
  carries up to ten attachments. Markup bakes numbered points and drawn marks into a
  staged photo. Its comments travel as text beside it. Nothing uploads until you tap
  Send.
- Paste an image, a video or a file into the field, as in Messages: Paste shows in the
  field's menu when the pasteboard holds one, and ⌘V works too. Plain text pastes as
  text. A screenshot copied from the share sheet pastes as a photo.
- Drop images, videos or files from another app, such as Files, Photos or Safari, on
  the composer. A ring lights it while the drop hovers. It takes as many as the strip
  has room for and says how many it left out.
- Changed Files opens from a chat's menu for the whole chat, from the latest turn's change row for
  that turn, and from an edit in the run sheet for that one edit. Agent Edits compares each run's
  snapshots before and after it; an edit compares the two blobs it kept. On Mac shows those files
  in the folder now, and All Changes every uncommitted change as Staged, Unstaged and Untracked,
  current as `git.watch` reports them. Hold a file for Quick Look, Copy Path, or Discard Changes on
  a working-tree change. The purple Ask to Merge button sends a merge instruction to the chat's
  agent. The ⋯ menu creates a pull request with `gh`, pushing the branch first, or opens the one
  already open; when `gh` can't, it says why, as the desktop does.
  Long patches show their first 400 lines until you ask for the rest.
- A canvas from a session opens on its own screen in a web view.
- Tap a photo in a message to open the message's photos full screen. It expands out of its
  thumbnail as the background darkens. Pinch or double-tap to zoom, drag a zoomed photo around,
  swipe sideways between photos, and drag down to put it back into its thumbnail; a flick is
  enough. A tap hides the buttons: Close, Share, and Save to Photos, which asks for add-only access
  the first time. Under Reduce Motion it fades instead. VoiceOver reads the viewer as one
  adjustable image (swipe up or down for the next photo), and the escape gesture closes it.
- An image in a reply shows inline, fitted to the column and at most 360pt tall. A path is read
  from the chat's folder like a file link: relative to it, or absolute inside it. The app keeps
  each image in its Caches folder, keyed by host, folder, path and the file's version, so it
  downloads once until the file changes, and draws a copy at most 1600px on its long side. A
  placeholder holds the image's place while it loads; when it can't show, the placeholder says
  why and a tap tries again. Tap the image to view it full screen, at full resolution.
- In the composer's photo grid, hold a photo or video to preview it full size over a blur, with
  Add to Message or Remove from Message under it. A video plays muted. A tap still selects.
- A web link in a reply, a canvas, or tool output opens in Safari. A loopback address
  (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`, `0.0.0.0`) is the Mac's own, so it
  opens only when the server runs on this device; otherwise a toast says so. Hold a
  loopback link to copy it.
- Tap a file path in a reply to stream the file from the host into Quick Look. A
  relative path is read from the chat's folder, and an absolute path counts when it is
  inside that folder. A path outside the folder, a folder, or a missing file gets a
  toast. Hold the path for Quick Look and Copy Path. While a file loads,
  its link dims and a status line names it. Quick Look takes one file at a time, so a
  second tap starts no second download.
- Working and waiting chats show in a Lock Screen Live Activity and the Dynamic Island.
  The app drives it while it runs; in the background the server's pushes do. A chat that
  finishes or fails while you're elsewhere in the app shows a card above the tabs.
- Settings puts hosts, agent defaults and display preferences on the first
  page. Tailscale and Folders open directly from there. Swipe a host to edit
  or forget it. Forget requires confirmation.
- The subagents a chat starts show in its transcript where they were started, each with
  its state and elapsed minutes. Two or more that finished fold
  into one line that opens. While any runs, a pill above the composer counts them, as
  "1 needs you · 2 working", and turns blue while one waits on you. Its menu lists
  them and folds the finished ones into a submenu. Every row opens that agent's chat.
  A subagent's own chat shows its state and run time where the composer would be.

The app never reports a send as done before the host accepts it.

## Connecting a host

Remote access is Tailscale only. On the Mac, turn on Serve over Tailscale in Nyte's
Settings › Server. The server then joins the tailnet as its own device and serves its
API on `https://<node>.<tailnet>.ts.net`. This iPhone joins the same tailnet in one of
two ways, chosen under Connect Through in Add Host and in Settings › Tailscale:

- **Nyte**, the default for a new install. Nyte joins the tailnet itself as a device
  named `nyte-iphone`, so the phone needs no Tailscale app. The first connection opens
  Tailscale's sign-in page in the system sheet. Once you have signed in, pairing goes on
  with the same host. Closing the sheet returns to Add Host with the address kept and a
  Sign In to Tailscale button.
- **Tailscale App**. The app reaches hosts over the phone's network, through the
  Tailscale app's VPN. An install that had hosts before Nyte joined tailnets itself keeps
  this route, so an update changes nothing until you switch.

Sign in as the Tailscale user the Mac's server is signed in as. The server's gate admits
an untagged device of that user, so an embedded device needs no server change.

Tap Connect with Tailscale, then scan the pairing QR code or paste the pairing link
from Settings › Remote Access on the Mac. The link reads
`nyte://pair?address=<address>&server=<id>&name=<name>&token=<token>`. The app
refuses anything else, including a bare address, so a scanned code must be a pairing
link. The token is one-time, and the app never saves or logs it. The server admits this
iPhone by its tailnet identity, owner-only unless the Mac turns off Restrict to your
account.

The connect form checks the host before it saves anything. You can cancel each
attempt. When the app resumes a saved host that doesn't answer within ten seconds,
it reports No answer. Each failure says what happened and what to do next. It keeps
an unreachable address, a host that refuses this iPhone, a version mismatch, and a
server that isn't Nyte apart. Retry appears only where the same details could still
work. To change the wording, edit
[`src/computers/connect-copy.ts`](src/computers/connect-copy.ts).

### Built-in Tailscale

[`modules/nyte-tailscale`](modules/nyte-tailscale) runs Tailscale's `tsnet` inside the
app: a Go package in `go/`, built into a static `NyteTailscaleCore.xcframework` and
wrapped by an Expo module.

- Every byte to a tailnet host goes through the node. `hostSocket` in
  [`src/computers/tailnet.ts`](src/computers/tailnet.ts) is the socket opener the SDK's
  control socket and data lanes use. On the Nyte route it opens a `TailnetSocket`, a
  `URLSessionWebSocketTask` whose session routes every connection through a loopback
  SOCKS5 proxy into the node, with no fallback to the phone's own network. TLS and
  certificate checks stay URLSession's, end to end with the host. Pairing's diagnostic
  request takes the same path. Loopback addresses never use the node.
- The proxy asks every connection for a password only this process knows, since any
  app on the phone can connect to a loopback port. iOS takes listening sockets from a
  suspended app, so the core checks the listener before each connection and opens a new
  one when it has gone. Returning to the foreground also has the node rebind its
  sockets.
- The node's keys live in Application Support/Tailscale, excluded from backups and
  encrypted until the phone's first unlock. They don't follow a restore to another
  phone. Deleting the app deletes them.
- Sign-in uses `ASWebAuthenticationSession` with the shared Safari session. Tailscale's
  page never redirects back, so the sheet closes when the node reports that it's signed
  in. Signing out in Settings forgets the identity. The node sends Tailscale no logs.
- Setting `NYTE_TAILSCALE_LOG=1` in the Xcode scheme prints Tailscale's own logs.

The connection status covers the node: Sign in to Tailscale, waiting for a tailnet
admin's approval, and Tailscale stopped are blocked states, and a starting node reads as
connecting. Settings › Tailscale shows the device name, tailnet and account.

#### Building the core

```sh
sh modules/nyte-tailscale/scripts/build-core.sh
```

It builds the iPhone and both Simulator architectures with Go and Xcode in about a
minute, and does nothing when its inputs haven't changed (`FORCE=1` rebuilds). The
[`with-tailscale-core`](plugins/with-tailscale-core.cjs) config plugin runs it on every
prebuild, locally and on EAS, so `native` needs no extra step. Without Go on PATH, as on
an EAS builder, the script downloads the pinned Go and checks its SHA-256. The
xcframework isn't checked in: it's about 70 MB of static archives that would change on
every Tailscale update. Git and the update fingerprint both ignore it, and the
fingerprint hashes the Go source instead.

The Go module builds with `GOWORK=off` against its own `go.sum`, at the server's
`tailscale.com` version, and leaves out Tailscale features a phone that only dials out
never runs. It adds about 18 MB to the installed app, and about 7 MB to the download.
Its tests run a loopback tailnet: sign-in, the proxy, the Mac's view of the caller,
sign-out and signing in again:

```sh
cd modules/nyte-tailscale/go && GOWORK=off go test -race ./...
```

### Address policy

A pairing link's `address` must be HTTPS and carry no username, password, query, or
fragment. The app refuses plain HTTP to every host, loopback included, and says the
link has no Tailscale address.

`parsePairingLink` enforces this policy, and App Transport Security backs it up. Only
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
[`plugins/with-aps-environment.cjs`](plugins/with-aps-environment.cjs) writes the value
the variant needs. An earlier plugin's entitlements edit runs last, so keep it before
Voltra in the plugin list. Check with `expo config --type introspect`.

### Push

The Live Activity is a Voltra Dynamic Live Activity, `nyte_work`, whose entry is
[`src/activity/live-activity.tsx`](src/activity/live-activity.tsx). It renders the
`content-state.props` the server documents under `push.register`, so the app's own
updates and the server's pushes draw the same view. Voltra bundles the entry for the
widget extension, so it imports only `@use-voltra/ios` and plain modules beside it.
`@use-voltra/metro` wraps `metro.config.cjs` to serve it in development and bake it in
release builds, and needs `metro` and `connect` installed in this package.

While a server is active the app calls `push.register` with the bundle id, the
variant's environment (`extra.pushEnvironment`), the device token, the push-to-start
token with the `VoltraNyteWorkLiveActivityAttributes` attributes, and that server's
activity token. It holds `push.foreground` while the app is in front. Each server gets
its own activity, named `nyte-work-<server id>`. The server pushes nothing until its
owner sets `push.apns_key`, `push.apns_key_id` and `push.apns_team_id`. A tapped alert
opens `host/<server>/chat/<chat>`.

## Source layout

Start in `src/app/_layout.tsx` for startup, providers, the connection gate, and the
root stack. `(inbox)` holds the active host's tabs. Each tab has its own native
stack, so its toolbar and compact chat and new-agent pages stay above the tray.
Settings opens as a sheet. Markup uses a full-screen modal. Route files parse
params and render the owning feature's screen.

On an iPad, `src/workspace/` gives the root stack its `layout`, `screenLayout`, and
router. A window 700pt or wider shows the Inbox in a sidebar of 320 to 400pt, and every
page above it in a detail pane beside it. A narrower window, as on an iPhone, in Slide
Over, or in half of a Split View, stays one stack. Both panes draw the one navigation
state, so resizing or rotating the window keeps the open chat and its draft. Opening a
chat from a row, the palette, an alert, or a link, or opening New Agent, replaces the
page in the detail and highlights its row; a subagent still pushes onto its parent's
chat. Sheets and full-screen pages cover the whole window. In a wide pane,
`ReadingColumn` and `DockColumn` in `src/ui/layout.tsx` keep the transcript and the
composer to a 768pt column.

| Location | Owns |
| --- | --- |
| `src/app/` | Expo Router routes, the root layout, and thin route files. Nothing else: Expo Router reads every module here as a route |
| `src/runtime/` | The runtime polyfills the root layout imports first |
| `src/computers/` | Welcome screen, connect form, pairing scanner, host sheets, address and pairing-link policy, the saved hosts and which one is active, live host stores, and the gate's host context |
| `src/inbox/` | The Inbox: host switcher, project groups, session rows, search, filters and the session list |
| `src/chat/` | Conversation screen, transcript projection, messages, Markdown, tool sheets, canvases, and view helpers |
| `src/composer/` | Composer, the New Agent screen, drafts, dictation, completions, attachments, model and thinking controls, and folder starts |
| `src/answers/` | Answering a question the agent asked |
| `src/changes/` | Changed files, the review page, the review strip, and the merge request |
| `src/activity/` | The Live Activity, push registration, alert taps, Shortcuts catalog and `host/<server>` links |
| `src/settings/` | Settings sheet, saved hosts, and the device's display preferences |
| `src/annotate/` | Photo markup with numbered points, drawn marks, and comments |
| `src/media/` | Recent photos, the Files picker, local JPEG preparation, attachment limits, staged photos and files, and annotation notes |
| `src/development/` | Developer menu shortcuts |
| `src/workspace/` | The iPad workspace: when the window splits, which routes go to the sidebar and the detail, what a navigation selects, and which pane a screen is in |
| `src/ui/` | Theme tokens, edge insets and the reading column, shared glass buttons, groups, toasts, skeletons, and empty states |
| `modules/nyte-photo-access/` | Local Expo module for the limited-library picker and the photo grid's long-press preview |
| `modules/nyte-quick-look/` | Local Expo module for Quick Look and the Files picker, which copies any picked file into the app |
| `modules/nyte-attach/` | Local Expo module for the composer's paste and drop, and for exporting videos under the upload limit |
| `plugins/` | Source-controlled Expo native configuration |
| `scripts/` | Completion icon sync |
| `test/` | Behavior checks without native modules |

The main transcript and composer files:

| File | Owns |
| --- | --- |
| `src/chat/transcript.ts`, `transcript-items.ts` | Ordered rows, stable list items and run lookup |
| `src/chat/message-scroller.tsx`, `message-heights.ts` | Reading position and bounded, host-scoped measurements |
| `src/chat/user-message.tsx` | Message bubbles, delivery labels and actions |
| `src/chat/run-sheet.tsx` | Activity details for one run |
| `src/chat/markdown.tsx` | Native Markdown sized to its container |
| `src/chat/link-targets.ts` | What a link is: agent, web, loopback, or a file placed in the chat's folder |
| `src/chat/reply-links.tsx` | What a tapped or held link does, and the folder a chat's file links read from |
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

Each attachment uploads as its own blob through `files.upload` before the message is
journaled, so no attachment counts against a request's size. The limits come from the
host:

| Limit | Value | Where it comes from |
| --- | --- | --- |
| One upload | 8 MiB | `proto.MaxUploadBytes`, which the server's data lane enforces as it reads the body. The blob store itself takes 32 MiB (`BLOB_LIMIT`). |
| An image the model sees | 2000 × 2000 px, 4.5 MiB of base64 | `IMAGE_LIMITS`. The host resizes anything larger before the provider gets it. |
| Attachments per message | 10 | The app's own bound on the strip and on one turn's images. |

The app re-encodes each photo as a JPEG of at most 1568 px on its long side. That is
the most Anthropic's models look at before they scale an image down themselves, and it
is inside the host's limit, so the host never resizes it again and marked-up
coordinates stay true. A photo's JPEG stays under 1 MiB of base64, because the draft
keeps it in MMKV until it is sent. A photo that is still larger at 1024 px is refused
with a message.

A file from Files keeps its real name and MIME type. The app copies it into
Application Support, so a draft that holds it survives a relaunch, and deletes the
copy once the host has answered the message or you remove the chip. A file over 8 MiB
is refused when you pick it. An image picked from Files is staged as a photo. A pasted
or dropped item goes the same way: an image becomes a photo, a video is exported, and
anything else is a file under the same limits. Items past the tenth are refused with
the count left out.

A video, from the photo grid, the tray, Files, a paste or a drop, is made to fit the
upload limit before it is staged. One already under 8 MiB is kept as it is. Anything
else is exported with `AVAssetExportSession` as an H.264 MP4, at the first of 1280 ×
720, 960 × 540, Apple's medium quality and Apple's low quality whose size estimate
stays under 90% of 8 MiB. An export that still comes out over 8 MiB tries the next
preset. When none fits, the video is refused with the limit, usually from the
estimates alone before anything is encoded. The chip shows the export's progress, and
removing it cancels the export. Send waits until every export has finished. The
staged video, its poster frame and its length are kept in the draft like any file,
and it travels as a `file` part with its real MIME type. Pending exports aren't kept:
a video still exporting when the app quits has to be picked again.

The field's paste goes through the `nyte-attach` module. React Native's `TextInput`
has no paste event and no custom menu items, so the module replaces `paste:` and
`canPerformAction:withSender:` on its `RCTUITextView`. It only changes fields inside
the composer's drop zone, and only when the pasteboard holds an image, a video or a
file. Checking that reads the pasteboard's types, which iOS allows without asking.
iOS asks the person to allow pasting only when the app reads the items: never for the
field's own Paste or ⌘V, and once for a Paste in the + menu, which
`attachments.pasteAttachments()` and `attachments.pasteOffered` serve.

The app asks for camera or photo access when you first open that panel. The Simulator
has no camera, so test attachments with its photo library. Dictation uses
`expo-speech-recognition` and stops when the composer's screen loses focus.

### Known gaps

- The host shows the model an attached image, but only a one-line note for any other
  file: its name, size and type (`fileContent` in the host's `user-content.ts`). The
  agent has no tool that reads an attachment's blob, so it can't yet read a PDF or a
  log attached from the phone.
- Recent photos stop at the newest 24. The grid doesn't page further back.
- The host gives the model only the one-line note for a video, so the agent sees its
  name, size and type, not its frames.
- A Photos video stored only in iCloud downloads in full before its export starts, and
  that download can't be cancelled.
- Pushes need the server's APNs key. Until then the Live Activity goes stale 15 minutes
  after the app leaves the foreground. See [Push](#push).

## Design

This section defines the app-wide interface contract. Shared values live in
[`theme.ts`](src/ui/theme.ts). Features use its color, type, spacing, size, and radius
roles through the shared UI components. React Strict DOM supplies native layout and
the `css` API. Native controls own their system materials and interaction states.

### Type and spacing

Layout values are logical points. The table gives base font size and line height at
the default text size. Native iOS resolves semantic text styles as Dynamic Type
changes. React Strict DOM fixed line heights use pixel strings, such as `"24px"`.
Native `TextInput` and Markdown style props use numeric values.

The source-backed roles come from the recovered Codex iOS 1.2026.328 declarations.
The local evidence is retained in `references/codex-mobile/docs/70-list-items.md`
and `60-layout.md`. Screenshot measurements record their viewport and capture scale.
Nyte's additional roles name a product choice in the table.

| Role | Font / line height | Weight | Basis |
| --- | --- | --- | --- |
| Body, chat titles, and list labels | 17 / 24 | Regular | Codex Body declaration |
| Section title | 17 / 22 | Medium | Codex BodyMedium declaration |
| Group heading and native title | 17 / 22 | Semibold | Codex Headline declaration |
| Secondary content | 15 / 20 | Regular | Codex Subheadline declaration |
| Metadata, activity, and sidebar time | 13 / 18 | Regular | Codex Footnote declaration |
| Compact context | 12 / 16 | Regular | Codex Caption declaration |
| Sidebar navigation | 22 / 28 | Regular | Nyte navigation role |
| Sheet title | 22 / 28 | Semibold | Nyte sheet role |
| Home greeting | 34 / 40 | Semibold | Nyte greeting role |
| Transcript paragraphs | 17 / 26 | Regular | Nyte reading role |
| Code | 13 / 18 | Regular, Menlo | Nyte code role |

The spacing scale has a 4pt base. Its main steps are 8, 12, 16, 20, 24, and 32pt.
A 6pt gap joins a small glyph and its label. Screen gutters are 16pt, composer
gutters are 24pt, and sheet insets are 20pt. `Inset`, `Bar`, and `Row` place content
against those edges. Reading
content fits a measured column of at most 768pt inside its pane.

Interactive targets have a 44pt minimum in each dimension and grow with their
content. Standard action and row glyphs are 20pt, with 12pt disclosure chevrons.
Bottom and sidebar navigation glyphs use a shared 24pt role. The bottom tray uses
86pt slots and a 66 × 40pt selected lens. Repeated rows reserve
fixed glyph and trailing-action columns, while the text column grows and shrinks.
Use border-box sizing where a declared row height includes its padding. Row heights
are minimums so translated text and Dynamic Type can enlarge them.

At the default text size, a chat row has an 80pt minimum. Its 64pt content
minimum sits inside 8pt of top and bottom padding. Provider tiles occupy a fixed
28pt slot. The trailing time keeps its width, moving below the title at
accessibility sizes. Sidebar rows measure at least 44pt, with 56pt for a title
and activity line. Command-panel choices have a 44pt minimum.

Chat lists scroll inside the available page height. The final row can scroll clear
of the measured composer dock, with 16pt of visible clearance in the end-of-list
scene. The footer only shows Show more when another page is available.
Archived chats is also available under Chat views in the command panel.
The archive shows the source folder on each chat.

### Color and materials

The light and dark palettes are the semantic roles in `theme.ts`. The appearance
setting goes through `Appearance.setColorScheme`, so React Native, React Strict DOM,
navigation, and native controls switch together. Camera and photo surfaces use
`DarkScheme`. Top-level Settings icons use system-colored tiles, and detail rows use
bare symbols or their actual profile images.

Content cards use the flat `opaqueCard` fill, #F3F3F5 in light appearance and
#202020 in dark, with a continuous 20pt radius. They have no gradient, outline,
shine, drop shadow, or native blur. A waiting chat keeps its status text and
an 8pt blue dot with a 2pt ring on the upper corner of its provider tile.
Folders and the Chats tab use the same mark. Chat rows keep their 80pt minimum.

Body and control text require at least 4.5:1 rendered contrast. Large text requires
3:1, as do meaningful control boundaries and icons. Check alpha colors against their
composited background in both appearances, including glass and Reduce Transparency.
State has a word or glyph alongside its semantic color. Primary emphasis belongs to
one filled action in a view.

Screen actions are `Stack.Toolbar` items, with their glass supplied by iOS. Floating
controls use `GlassButton`. Content actions use the
React Strict DOM `Button` with a React Native press target. Native menus, pickers,
toggles, and sheets use Expo UI or Expo Router.

[Expo GlassEffect](https://docs.expo.dev/versions/latest/sdk/glass-effect/) handles
the plain-view fallback. `GlassSurface` keeps the text input mounted beside its
backdrop as the composer changes shape. The completion menu and attachment
surface animate the native effect. `GlassTitle` keeps a chat title legible, and
`GlassLens` draws the tray selection. One Reduce Transparency subscription
updates the opaque fills on all these surfaces.

The shared `Drawer` uses `nyte-native`'s `SidebarBackdropView`, backed by UIKit
`UIVisualEffectView` with `systemMaterial`. A paused `UIViewPropertyAnimator` follows
UI-thread drawer progress through `fractionComplete`, while the blur view and its
ancestors stay at alpha 1. A separate horizontal tint gradient uses progress-driven
opacity. Both layers stay fixed across the window. Only the sidebar content
translates over the current page in its existing position. The closing gesture stays
on a stationary full-window view, so a touch anywhere, including the screen edge,
can catch and reverse a settling sidebar. Its shade stops and
navigation layout are Nyte values. Reduce Transparency uses a solid elevated fill.
Reduce Motion keeps selection and state feedback while removing travel, stretch,
and overshoot.

### Navigation and rows

The sidebar and bottom navbar read Chats, Home, and Folders from the same
[`INBOX_TABS`](src/inbox/inbox-navigation.ts) definition. Labels, routes, outline
symbols, and chosen symbols stay in one place. The selected bottom item rests on a
flat matte `opaqueCard` pill, #F3F3F5 in light appearance and #202020 in dark. A held
press or drag activates regular glass. Release or cancellation immediately starts
the 120ms native effect and matte-fill transition. Position, stretch, and release
scale settle independently; material does not wait for those springs. Material
state stays on the UI thread, with the native glass view and its ancestors at full
opacity. The material states and fill values are Nyte's choices from the supplied
reference. Reduce
Transparency keeps the matte fill throughout. Under Reduce Motion, release returns
it to matte with the instant settle.

The named host selector stays in the native bar. Chats adds a folder filter and
a one-tap eye. Both scopes share the root route. `?active=0` shows all chats.
The older `/agents` and `/active` links select the corresponding scope.

Pull down at the top of a page to open the command panel. After subtracting the
native scroll inset, the toolbar tracks the first 40pt and eases to a 52pt stop.
At 64pt a haptic signals that release will open search. Backing up below 54pt
cancels it. Momentum and interactive keyboard dismissal cannot open the panel.
The panel shows Quick actions, Active chats, Chat views, Start in folder, and Hosts
as applicable. Typing brings matching chats to the top and drops empty groups.
The results fit their content up to 456pt and stay above the keyboard.

The tray stays mounted across tab changes, and route content mounts lazily.
Each Inbox tab keeps its primary screen and at most one content detail. Opening
another detail replaces the previous detail in the active history. A run can add
one native sheet above it; a later run sheet replaces the earlier one. Native Back
and the leading-edge Back gesture return from a detail to its primary screen.
Re-tapping the selected tab dismisses to its primary screen. Switching tabs also
starts at the destination's primary screen. A project detail can open a chat from
the command panel, and Back returns directly to Projects.

The shared route layout exports a group-specific `unstable_settings.anchor` for
Home, Chats, Search, and Projects. Cold chat links keep the correct primary screen
beneath them. Canonical `/new` stays on the root stack for Settings and wide windows;
the compact sidebar uses each tab's explicit `newHref` to keep New Agent in its tab.
Settings, model selection, and the other native modal flows sit outside the
sidebar gesture scope.

Home shows Nyte’s mark and greeting. A dot on Chats indicates waiting requests.
Each tab is a separate VoiceOver target with a recent items action. The selected
primary tab also offers Open sidebar and Search chats and commands. Holding a tab
opens its recent items without changing the selected page. Drag horizontally to
preview a tab and release to switch. A small reversal near a boundary keeps the
current preview. A vertical swipe cancels selection.

Chats, the tray, composer, sidebar and filter share the SDK's live feeds for
the active host. The sidebar keeps folder groups and pins. Chats virtualizes each
heading and session independently, with activity groups or pins and dates.
Rows keep a full accessible title when the visible title is truncated.
Activity and stale-state wording come from the shared presentation helpers.
New and a chat selection close the sidebar before navigating. The Folders tab
and its long-press menu share the same order and activity summaries.

Conversation messages use `humanBubble` and its text role for the person's messages.
Assistant replies use the themed canvas and reading role. One status line follows
the live run. Routine labels stay visible for at least 800 ms. The elapsed clock
appears after a minute. Questions, approvals and terminal outcomes bypass the timer.

The SDK applies every update. A burst of edits to the same live answer publishes
once per animation frame. Other changes publish immediately. Enriched Markdown
receives one selectable document. Inline repair normally touches only the growing
paragraph, leaving earlier source unchanged for native reuse.

LegendList keeps the reading position as rows change. Each host stores up to 20
settled row measurements in each of 30 recent layouts, keyed by chat, head,
available width, font and text scale. Measurements store a revision hash and size
without message text. The read cursor advances while the focused conversation
is visible at the end.

Loading, empty, offline, error, busy, and disabled states have explicit UI. Connection
wording comes from `statusCopy`. `StatusLine` is centered and read-only. Nyte
reconnects automatically. The host menu opens Connection for diagnostics. Saved
chats remain readable. With no local copy, the drawer illustration explains what
is unavailable and offers sign-in only when needed.
Busy actions disable repeated presses and expose their busy state to VoiceOver.
Host failures for rename, pin, delete, or opening a link appear as toasts. Loading
lists draw skeleton rows.

### Sidebar gesture ownership

Chats, Home and Folders share one sidebar. Its one-finger pan covers the
scrollable body of each primary page. The native header, composer and tray
remain outside the recognizer. Movement past 12pt to the right starts the
drag. Moving 8pt vertically first leaves the gesture with the list.

Only the panel moves. The page and its chat rows stay still. The overlay
takes over touches and accessibility focus after release. Taking over during
the opening drag would cancel the original touch on iOS. A drag beyond 88pt
or a quick rightward flick opens the sidebar. Swipe left, tap Close or use
accessibility Escape to dismiss it. A new drag can catch a settling sidebar.

Hold a chat on a primary screen for its native action menu. In a folder or
Archived chats, swipe left to archive or unarchive. The action grows with
Dynamic Type. Native Back owns the leading edge on detail screens. Sheets
retain their vertical dismissal gesture.

### Composer, keyboard, and safe areas

The idle capsule and native toolbar glass are both 44pt tall at standard text
size. A 24pt gutter surrounds each side of the capsule. Its 6pt inner insets
are horizontal. The + and microphone have 44pt targets. The surrounding `Bar`
adds 8pt above and below, making the resting dock 60pt tall.

Focus, draft content or an active composer phase reveals the options above
the input. The input stays mounted in the bottom row and grows to six lines
before it scrolls. The dock adjusts for Dynamic Type and attachments.

These composer dimensions are Nyte choices guided by the supplied reference crop.
The recovered Codex source supports several adaptive composer variants. The model
chip opens the native model and thinking sheet. Response controls keep their
measured slots. Draft text and staged attachments survive navigation through the
existing per-host draft stores. Projects starts new agents through project actions.

Keyboard Controller moves the composer with the keyboard. The transcript reserves
the dock's measured height, including visible status and activity rows. Each pane
uses its actual safe areas and header height. Tab pages have a clipped viewport
above the 44pt navigation tray and physical bottom safe area, 78pt reserved
on the 420 × 912pt iPhone Air. Projects and other list content cannot scroll behind
that region. The page's local bottom safe area is zero; composer and keyboard
geometry retain the reserved window offset and account for it once. Native sheets
reset that offset and read their own safe areas. Command and photo modals also use
their own safe-area provider. System swipe dismissal stays available, and a
subsequent screen opens after dismissal completes.

The attachment menu grows from + in the keyboard's window, then expands into the
camera or photo panel. The field, composer, and keyboard keep their positions below
it. The menu and panel share a top edge. The panel grows right and down to the
screen's bottom edge, where its corners follow the display. Each side's content
keeps its layout and scales with the shape while the content cross-fades. A photo
tapped in the grid flies into Done while the panel covers the strip.
The geometry and springs come from the recorded reference interaction used by
`attachment-morph.ts`.

Holding + opens the recent-photo tray. Releasing away from a tile leaves it open.
Each tile toggles its media in the strip and shows a ring and check when selected.
The tray belongs to the composer's view tree. Its tile row and the area above the
band receive touches, while the transcript scrolls beneath and the field and Send
remain available. VoiceOver opens the tray through the attachment button's
recent-photos action and closes it with the escape gesture.

The `@` and `/` completion menu sits 8pt above the capsule and shares its gutters.
Its 52pt rows lead with the desktop command, skill, file, or folder glyph, followed
by `label · detail`, with separators aligned to the text. Five rows show before the
virtualized list scrolls. Accessibility text sizes allow two lines per row, and the
menu stays clear of the header. Moving the caret through a completed file reference
keeps search closed. The controlled draft, camera, media staging, annotation, and
source licenses are described in the feature sections and the references below.

### Navigation performance

An accepted release requests its destination immediately. The UI-thread lens settles
independently of route rendering and host reads. A new gesture can interrupt that
settle. Haptics and icon changes occur at discrete selection crossings. The tray
schedules zero app-owned frame callbacks while idle or hidden, and switching tabs
keeps the tray and its draft owner mounted.

The response target is at least a 50% reduction in p95 release-to-visible-frame time
against a recorded baseline. Compare the same Release configuration, device, data,
text size, appearance, and interaction sequence. Record cold and warm navigation
separately. Report the before and after values, run counts, capture timing, and the
calculation used for the percentage.

Smoothness is measured separately through hitch duration, hitch-time ratio, and
frame timing. CPU traces identify work that delays rendering. Simulator results
cover that host and runtime. A physical iPhone verifies display refresh behavior,
GPU rendering, thermal effects, and haptic timing. Browser mirrors and recorded
video also have their own sampling cadence.

The matched before-and-after performance result is pending. The 50% figure remains
a target until comparable measurements establish it.

### References

| Source | Used for |
| --- | --- |
| [Cursor for iOS 1.13.0](https://apps.apple.com/us/app/cursor/id6767085653) | Compact bottom input layout observed in the official App Store screenshots, implemented with Nyte's native input and glass components. |
| [rit3zh/expo-morphing-menu](https://github.com/rit3zh/expo-morphing-menu) at `0aca4280254850ad065987bb8641ba69ae8ac891`, MIT | Ported glass surface over the keyboard, its menu and panel morph, photo cells, thumbnail entry and removal, and photo flight. See [NOTICE.md](NOTICE.md). |
| [rit3zh/expo-composer-hold-menu](https://github.com/rit3zh/expo-composer-hold-menu) at `d3c3dd96dffb8cf79a2d406688630e04747f2a9a`, MIT | Holding + fans recent photos into a tray. Ported hold gesture, release behaviour, tile metrics and springs. See [NOTICE.md](NOTICE.md). |
| [Margelo's AI chat demo](https://github.com/margelo/ai-chat-demo) at `6280b1f0f6d53d557b160481185e7bdfa7385cb6` | Chat and keyboard behavior. It has no license file, so none of its source is copied. The app reimplements the patterns with published libraries. Its provider connections, embedded keys, and fake history are not used. |
| Mehdi Davoodi's MIT ChatGPT model-selector demo (`@mehdi_made`) | Thinking gauge geometry and springs |
| [Reacticx](https://github.com/rit3zh/reacticx) at `58479704f1f831913970aa5e78e3691bcb9fa3f7` | Toast and shimmer patterns, reimplemented on Reanimated and Gesture Handler |
| [T3's composer layout](https://github.com/pingdotgg/t3code/blob/68c2277f500bbbb299396bcdcd0aec60dcb5db9d/apps/web/src/components/chat/ChatComposer.tsx#L5925) and [mobile thread feed](https://github.com/pingdotgg/t3code/blob/0c5771d60a8ef2db34dfbbc142f7524badc829e0/apps/mobile/src/features/threads/ThreadFeed.tsx) | The 768pt chat width, compact gutters, and `chat/conversation-layout.ts` measuring one content column and handing rows explicit widths |
| [T3's native header items](https://github.com/pingdotgg/t3code/blob/8657eecb28bc8c767510cc6b9d852b628047c604/apps/mobile/src/features/layout/native-glass-header-items.ts) and [native layout metrics](https://github.com/pingdotgg/t3code/blob/8657eecb28bc8c767510cc6b9d852b628047c604/apps/mobile/src/native/native-layout-metrics.tsx), MIT | Native controls own their glass and screen geometry. Nyte uses Expo Router's measured header and sheet-local safe areas. No T3 source is copied. |
| [T3's native sidebar host](https://github.com/pingdotgg/t3code/blob/5860bfcc94085d5f1496f85ad251960f8606aa6e/apps/mobile/src/features/layout/createWorkspaceStackNavigator.ios.tsx#L337-L395), MIT | A stationary host owns the sidebar gesture while its panel moves. Nyte keeps its custom material and UI-thread motion, with the recognizer on a stationary full-window view. No T3 source is copied. |
| [T3 mobile thread filters](https://github.com/pingdotgg/t3code/blob/f0b0b976f49aab99f18af5fcf761963a45796f99/apps/mobile/src/features/home/ThreadListFilters.tsx) | Host selection and folder filtering are independent of which chats count as active. |
| [Rex on iOS](https://apps.apple.com/us/app/rex-by-superlogical/id6813649254) and the supplied mobile reference | Host and session navigation. The requested notification mark uses Nyte's own blue and icon geometry. |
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
| `expo-glass-effect` | Native materials for the composer, menus, titles, and interacting tray pill |
| `react-strict-dom`, `@nyte-ai/ui/platform-colors` | StyleX-compatible native layout and shared Nyte colors |
| `@legendapp/list` | Virtualized transcript and sent-message anchoring |
| `react-native-keyboard-controller` | Native keyboard coordination |
| `react-native-enriched-markdown`, `remend` | Native Markdown and repair of incomplete streamed Markdown |
| `@use-voltra/ios`, `@use-voltra/ios-client`, `@use-voltra/metro` | The Dynamic Live Activity, its push tokens, and its baked bundle |
| `expo-notifications` | Alert permission, the device token for `push.register`, and alert taps |
| `expo-speech-recognition` | On-device dictation and mic level |
| `react-native-vision-camera` 5, `react-native-nitro-modules`, `react-native-nitro-image` | Photo capture and QR scanning |
| `expo-media-library`, `expo-image-manipulator` | Library photos, saving a chat's photo to Photos, and local JPEG resizing |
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
transcript rows, the canvas bridge, hold-tray phases, photo and video selection, video
durations, staged files in a saved draft, and attachment limits. `export` writes a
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
| `modules/nyte-tailscale` | Tailscale's `tsnet` in Go, the node's status, sign-in, and the sockets that reach a host through it. See [Built-in Tailscale](#built-in-tailscale). |
| `modules/nyte-photo-access` | A local Expo module that presents the limited-library picker and resolves when it closes. The installed Expo API has no such callback. Autolinking picks it up from `modules/`, and no shared dependency is patched. Its `PhotoPeekView` draws the grid's long-press preview on the cell's own window: keyboard-controller puts the attachment surface straight on the window, outside any view controller, where UIKit's context menu doesn't present. |
| `modules/nyte-native` | Haptics, hardware-keyboard commands, and the Caches folder that keeps images a reply shows from the host, with ImageIO's downsampled copy to draw. |
| `modules/nyte-attach` | A local Expo module. Its drop zone view wraps the capsule with a `UIDropInteraction`, and it replaces `paste:` and `canPerformAction:withSender:` on React Native's `RCTUITextView` so a field inside that zone pastes images, videos and files. Other text fields keep React Native's behaviour. It also exports videos with `AVAssetExportSession` and keeps what it receives in the same `NyteAttachments` folder as the Files picker, so `nyte-quick-look` reads and removes those copies too. |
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
- With the Tailscale app off, pair through Nyte: sign in, cancel once and sign in from
  Add Host, then check Settings › Tailscale. Leave the app in the background for ten
  minutes, return, and confirm the host reconnects. Switch to Tailscale App and back.
