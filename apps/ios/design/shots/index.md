# iOS design shots

Real renders of Nyte Preview, connected to the Mac's running Nyte host, for pixel-accurate Paper docs.

## Device and build

| | |
| --- | --- |
| Device | iPhone 18 Pro Max Simulator, iOS 27.0 (24A434), UDID `FE800A27-488B-4B8B-B8A7-51BC507EADA9` |
| Build | Nyte Preview `0.3.4-nightly.20261127.213932`, Release, `-sdk iphonesimulator`, JavaScript bundle embedded, EAS Update off |
| Source | `7974ba40c` plus the working tree on 27 Nov 2026 (`apps/ios` is untracked in git) |
| Xcode | 27.2 (27B52) |
| Host | `Workgyver`, connected as `http://127.0.0.1:7421` |
| Status bar | Overridden to 9:41, full battery, 4 bars, Wi-Fi 3 |

## Scale

`sips -g pixelWidth -g pixelHeight 01-inbox.png` gives 1320 × 2868. Every shot here has that size.
The device is 3×, so a shot is 440 × 956 points. Divide pixels by 3 to get points.

## How to reproduce

From `apps/ios`:

```sh
sh scripts/simulator-shots.sh build      # Release build for the Simulator, install, launch
sh scripts/simulator-shots.sh forward    # keep running: serves the host socket on 127.0.0.1:7421
```

Then, in the app, tap Connect Manually, enter `http://127.0.0.1:7421` as the Address and `Workgyver` as the
Name, and tap Connect. The Keychain keeps the host across relaunches and later `install` runs.

`sh scripts/simulator-shots.sh open /settings` opens a route through the `nyte-preview://` scheme. iOS asks
"Open in “Nyte Preview”?" first; tap Open (`axe tap --label Open`).
`sh scripts/simulator-shots.sh shot <name>` writes `<name>.png` here.
`xcrun simctl ui <udid> appearance dark|light` switches the appearance.

Capture rules learned on the way:

- Switching the appearance closes an open native menu. Reopen a menu after each switch.
- The keyboard keeps its old appearance after a live switch. Open the keyboard after switching.
- Close a native menu by tapping empty space that the menu doesn't cover. A tap inside the menu picks an item.
- Hold `+` with `axe touch -x 40 -y 890 --down`, wait a second, then `axe touch -x 40 -y 890 --up`. The
  tray stays open after the lift. A tap on a tile adds or removes that photo; `×`, a tap above the
  tray or a swipe down puts it away.
- The Files picker runs outside the app, so `axe describe-ui` doesn't list it; tap it by coordinates.
  A file copied into the Simulator's `File Provider Storage` folder (the `FileProvider.LocalStorage`
  app group) shows under Browse › On My iPhone.
- `xcrun simctl privacy … grant photos` terminates the app, so the script grants it before it launches.
- Sample photos come from `packages/lab/.local/video/public/photos` via `xcrun simctl addmedia`.

Each light shot `NN-name.png` has a dark twin `NN-name-dark.png`, except where noted.

## Shots

| File | Screen and state | How to reach it |
| --- | --- | --- |
| `00-welcome` | Welcome, no host saved | Fresh install, launch |
| `00-connect-form` | Add Host form, empty (light only) | Welcome › Connect Manually |
| `00-connect-form-filled` | Add Host form, filled in (light only) | Type the address and name |
| `01-inbox` | Inbox, top | `/` |
| `02-inbox-scrolled` | Inbox scrolled, rows under the header buttons | Swipe up from y 750 to 250 |
| `03-host-switcher` | Host switcher menu | Tap `Host Workgyver, switch host` (top left) |
| `04-host-options` | ··· menu: New Agent, Edit Host, Reconnect | Tap `Host options` (top right) |
| `05-filter` | Project filter menu | Tap `Filter by project` (bottom toolbar) |
| `06-search-active` | Agent search, focused, empty | Tap `Search` (bottom toolbar) |
| `06-search-query` | Agent search, query `paper` | Then type `paper` |
| `06-search-pulldown` | Chats and commands search | Pull the inbox down from the top |
| `07-active-only` | Only working and waiting agents | Tap `Show only active agents` (eye) |
| `08-settings` | Settings, top | `/settings` |
| `09-settings-scrolled` | Settings, middle | Scroll Settings |
| `10-settings-bottom` | Settings, end, with Forget | Scroll Settings to the end |
| `11-edit-host` | Edit Host sheet | ··· › Edit Host. Dismissed by swiping down, never saved |
| `12-new-agent` | New Agent, no project chosen | `/new` |
| `12-new-agent-project` | New Agent for `nyte` | Inbox › `+` beside `nyte` (`New agent in nyte`) |
| `14-attachment-menu` | The attachment menu over the composer and keyboard: Camera, Photos, Files, Paste. Taken before the morph rework, still shows the capsule grown | New Agent › tap `+` (`Add attachment`) |
| `15-photo-grid` | Photo panel, nothing staged. Taken before the morph rework | Attachment menu › Photos |
| `16-photo-selected` | Two photos staged from the grid; the Done button counts them. Taken before the morph rework | Tap two photos. The grid stays open |
| `morph-compare-*` | The reference recording (top row) beside Nyte (bottom row), aligned on each motion's start: open, menu to photos, back, menu to camera, close. Dark only | Built from `morph.mov` and the reference by script |
| `morph-size-compare` | The reference's menu and photos frames beside Nyte's menu and photo panel with one and three photos picked, each scaled to 884 px wide. Nyte is the `Nyte iPhone Air` Simulator (420 × 912 pt), keyboard up, dark, 5 Dec 2026 | New Agent, focus the composer, tap `+`, then Photos and tap one, then two more photos |
| `morph.mov` | Nyte doing the reference sequence: open, Photos, back, Camera, back, Files, close. About 20 fps, from `axe record-video` | New Agent with the keyboard up |
| `17-composer-photo-staged` | Composer holding staged photos and a file chip | Stage photos and a file from Files, then tap `×` |
| `18-hold-tray` | Hold tray left open after the finger lifts, with chosen photos checked | Press and hold `+`, then lift |
| `19-camera-unavailable` | Camera panel with no camera to show | Attachment menu › Camera, Allow. The Simulator has no camera |
| `20-chat-waiting-subagents` | Root chat waiting on subagents, subagent rows and Stop above the composer | `/chat/78976d74-ef3a-487f-b077-26ea0a22343f` |
| `21-chat-options` | Chat ··· menu | Tap `Conversation options` |
| `22-chat-subagents` | Subagents submenu | ··· › Subagents |
| `23-chat-finished` | Finished chat: purple merge button and review strip | `/chat/27814fcd-177c-4d6a-9f89-7020f59e0d9a` |
| `23-chat-finished-scrolled` | Same chat scrolled up, strip over the transcript | Swipe down in the transcript |
| `24-review` | Review page | `/review/27814fcd-177c-4d6a-9f89-7020f59e0d9a` |
| `24-review-scrolled` | Review page scrolled into the summary | Swipe up |
| `25-changes` | Changed Files, Agent edits | `/changes/27814fcd-177c-4d6a-9f89-7020f59e0d9a` |
| `26-changes-patch` | First file expanded to its patch | Tap the first file row |
| `27-changes-on-mac-loading` | On Mac segment, still loading | Tap On Mac. It never finished, see below |
| `28-changes-uncommitted` | Uncommitted segment | Tap Uncommitted, wait about 10 s |
| `29-chat-working` | Working subagent chat: Runs on its own, Stop, Open Parent | `/chat/8dc99673-dd31-4f47-ac1d-8908bd8b6a49` |
| `30-activity-sheet` | Activity detail sheet | In `23-chat-finished`, tap a `Ran 2 commands` row |
| `31-model-picker` | Choose model sheet | Settings › Model |

The completion menu shots come from the 5 Dec 2026 working tree, built from `/tmp/nyte-ios-verify`.
The chat is `Turn change card`. Empty its saved draft before typing.

| File | Screen and state | How to reach it |
| --- | --- | --- |
| `completion-menu-slash` | `/` menu, glass over the end of the transcript (dark twin `-dark`) | Focus the composer, type `/` |
| `completion-menu-mention` | `@` menu, files named by the folder they're in (dark twin `-dark`) | Type `@` |
| `completion-menu-notice` | One-row notice, light only | Type `@zzqqxx` |
| `completion-menu-entrance` | Frames 33 ms apart: the glass materializes, then the rows fade in | `simctl io recordVideo`, type `/`, `ffmpeg … tile` |
| `completion-menu-reduce-transparency` | Solid menu and capsule, light only | `defaults write com.apple.Accessibility EnhancedBackgroundContrastEnabled -bool true` in the Simulator, relaunch |
| `completion-menu-accessibility-text` | Two-line rows at Accessibility Large, light only | `xcrun simctl ui <udid> content_size accessibility-large`, relaunch |
| `completion-menu-attachments-dark` | `@` menu, then `+`: the menu steps aside for the attachment surface | New Agent, type `@`, tap `+` |

The chat ids belong to the host as it was on 27 Nov 2026. Pick current ones with
`nyte api call sessions.list '{}' --host-url http://127.0.0.1:7421 --json`.

The subagent shots come from the 5 Dec 2026 working tree, in the chat `iOS app improvements`
(`/chat/2535fbbb-8e57-4d24-8876-95b749726a54`), on a second iPhone 18 Pro Max Simulator, since another
agent was driving `FE800A27`. `before` is the installed build; `after` is the same binary with the
JavaScript bundle rebuilt from the redesign. Each has a `-dark` twin unless noted.

| File | Screen and state | How to reach it |
| --- | --- | --- |
| `subagents-before-inbox` | Inbox: working rows lead with the moon, read as a pale dotted grid; "Working in the background" | `/` |
| `subagents-before-pill` | Dock pill: `diamond` and "4 Agents" | Open the chat, scroll to the end |
| `subagents-before-pill-menu` | Pill menu: `ellipsis.circle` on every row, titles only | Tap the pill |
| `subagents-before-transcript` | No row for the agents the chat created; only "Worked 1m 34s" (light only) | Scroll up to "subagent status showing is bad" |
| `subagents-before-run-sheet` | Run sheet top | Tap `Worked 1m 34s` |
| `subagents-before-run-sheet-created` | "Created …" as plain lines: no status, no link | Scroll the sheet to the `create` calls |
| `subagents-before-subagent-chat` | Subagent chat: "Runs on its own", Stop, Open Parent | `/chat/4d3dcc03-cae9-4025-a7e3-c68b611ff370` |
| `subagents-after-inbox` | Progress mark; "3 working in the background" | `/` |
| `subagents-after-pill` | Pill: `sparkles` and "4 working" | As before |
| `subagents-after-pill-needs-you` | Pill orange with a hand: "1 needs you · 3 working" (light only) | While a subagent asks a question |
| `subagents-after-pill-menu` | Menu: Working rows with state and minutes, Failed, finished folded into a submenu | Tap the pill |
| `subagents-after-transcript` | The two agents this turn created, with state, clock and activity | As before |
| `subagents-after-transcript-finished` | A group with one finished and one working agent (light only) | Scroll up to "Fix attachment menu size" |
| `subagents-after-transcript-folded` | "2 agents finished", folded (light only) | Scroll up to "Finish iPad verification" |
| `subagents-after-transcript-unfolded` | The same group opened (light only) | Tap "2 agents finished" |
| `subagents-after-run-sheet` | Run sheet: the `create` calls as agent rows | Tap `Worked 1m 34s`, scroll |
| `subagents-after-subagent-chat` | Subagent chat: "Working · 1h 13m", Stop, Open Parent | As before |

## Not captured

- A chat waiting for an approval or an answer. None existed during the run, and making one would mean sending a message.
- A live camera. The Simulator has no camera, so `19-camera-unavailable` shows the panel without one.
- On Mac changes, loaded. The segment kept loading for over a minute for this chat.
- Edit Host and Settings pickers after a change, since saving would change the host or the phone's settings.

## Photo viewer

Taken on 5 Dec 2026 from a Release build of `/tmp/nyte-ios-verify` with this working tree's viewer, light
appearance. The chat is `iOS simulator check: reply with one sentence naming each attachment`
(`/chat/1c14dcca-7aa5-4c55-83fc-a8f0102d9c75`), whose first message carries three photos.

| File | Screen and state | How to reach it |
| --- | --- | --- |
| `viewer-01-chat` | The message's three photos in the transcript | Open the chat |
| `viewer-07-expanding` | First frame of the expand: photo 1 leaving its thumbnail as the background starts to dim | Tap photo 1 |
| `viewer-02-open` | Photo 2 full screen with Close, Share and Save to Photos | Tap photo 2 |
| `viewer-03-double-tap-zoom` | Zoomed in around the tapped spot | Double-tap the photo |
| `viewer-04-swiped` | Photo 3 after a swipe left, buttons hidden by a tap | Swipe left |
| `viewer-05-drag-to-dismiss` | Mid-drag down: the photo follows the finger, the chat shows through, photo 2's thumbnail is hidden | Drag down slowly |
| `viewer-06-dismissed` | Back in the transcript, thumbnail restored | Release past 100pt |
| `viewer-08-save-permission` | The add-only Photos prompt with the app's string | Save to Photos with Photos access reset |
| `viewer-09-share` | The system share sheet for the photo | Share |
| `viewer.mp4` | Zooming out, paging, tapping the buttons away and back. `axe record-video` caught about 10 fps into a 20 fps file, so it plays at double speed | `axe record-video --fps 20 --scale 0.5` |

| `viewer-10-grid-peek` | Photo grid, a photo held: lifted full size over a blur with Add to Message | `+` › Photos, hold a photo for 0.4 s, lift |
| `viewer-11-grid-peek-video` | The same for a video, playing muted | Hold a video |
| `reply-image-inline` | A reply's `![comparison](apps/ios/design/shots/morph-size-compare.png)` drawn inline from the chat's folder | Chat `iOS app improvements` (`/chat/2535fbbb-8e57-4d24-8876-95b749726a54`), scroll to the reply that starts "I fixed the menu and the photo panel" |
| `reply-image-viewer` | That image full screen at full resolution | Tap it |
