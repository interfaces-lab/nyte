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
- The hold tray shows only while the finger is down: `axe touch -x 44 -y 894 --down`, take the shot,
  then `axe touch -x 44 -y 894 --up`. Lifting without moving stages nothing.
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
| `14-attachment-menu` | Attachment menu: Camera, Photos | New Agent › tap `+` (`Add attachment`) |
| `15-photo-grid` | Photo grid | Attachment menu › Photos |
| `16-photo-selected` | One photo selected, Add 1 photo | Tap the first photo |
| `17-composer-photo-staged` | Composer holding a staged photo | Tap `Add 1 photo`. Removed afterwards, never sent |
| `18-hold-tray` | Hold tray of recent photos | Press and hold `+` |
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

The chat ids belong to the host as it was on 27 Nov 2026. Pick current ones with
`nyte api call sessions.list '{}' --host-url http://127.0.0.1:7421 --json`.

## Not captured

- A chat waiting for an approval or an answer. None existed during the run, and making one would mean sending a message.
- The camera. The Simulator has no camera.
- On Mac changes, loaded. The segment kept loading for over a minute for this chat.
- Edit Host and Settings pickers after a change, since saving would change the host or the phone's settings.
