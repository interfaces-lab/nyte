# Desktop settings, models, Customize and updates coverage

Conventions:

- `Source:` lines are repo-relative. In tables, paths are relative to `apps/desktop/src/renderer/` unless they start with `apps/` or `packages/`.
- Most failed actions raise an error toast with the button "Dismiss notification" (icon `close`), which stays until dismissed. Toast text is given in Result where it is specific. The MCP server and New Skill dialogs show the error inline instead. Pair, Turn Away, Refresh Plan Limits, Copy Path and Reveal fail without a message.
- Every dialog also closes with Escape or a click on the backdrop. Confirm dialogs close with Escape only.
- "None" under Icon means the control shows text only.
- "Settings window" is a separate window. The model picker, Customize and update surfaces draw in the main window.

## Model picker

Source: `apps/desktop/src/renderer/models/picker.tsx#ModelPicker`, `apps/desktop/src/renderer/models/chat-model-chip.tsx#ChatModelChip`
Opens from: the model button in the composer (new chat, follow-up, side chat, message edit) and the switch-model recovery on a failed turn
States: closed (button shows model name and detail such as "High · Fast"), no-model (button reads "Choose a model"), loading (button spinner until the model list arrives), disabled (composer disabled or submitting), no-providers (button replaced by "Add Provider" when no provider has a model), open (searchable list), single-group (group labels hidden), grouped ("Starred" first, then one group per provider), provider-disconnected (group label "{provider} · Not connected"), empty-search ("No models match “{query}”"), empty-offline ("No models available"), empty-hidden ("Every model is hidden", "Enable models in Settings › Providers."), empty-disconnected ("No providers connected", "Connect a provider in Settings › Providers.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| model-picker.trigger | {model name} {detail} | button | chevron-down (trailing) | click | Opens the menu above the button; accessible description "Model: {name}, {detail}" | models/picker.tsx:253 |
| model-picker.add-provider | Add Provider | button | plus | click | Opens [Settings window] on [Models settings page] | models/picker.tsx:227 |
| model-picker.search | Search models (placeholder and aria-label) | field | search | typing | Filters by model name, ID and provider name; first match is highlighted | models/picker.tsx:286 |
| model-picker.pick | {model name} {detail}, with checkmark when current | menu-item | provider icon, checkmark (current) | click | Chooses the model with its saved effort and modes, closes the menu, returns focus to the composer | models/picker.tsx:317 |
| model-picker.edit | Edit | menu-item | None | click on the word shown on the highlighted row | Chooses the model and opens [Model options submenu] | models/picker.tsx:410 |
| model-picker.edit-key | Edit | shortcut | None | ArrowRight on the highlighted row | Chooses the model and opens [Model options submenu] | models/picker.tsx:419 |
| model-picker.reset-row | Reset mark, no label (aria-hidden) | menu-item | refresh (mirrored) | click, shown on the highlighted row when its effort or modes differ from default | Resets the row to default and chooses it; menu stays open | models/picker.tsx:438 |
| model-picker.peek | {model name} | row | None | hover 600 ms | Shows [Model preview card] | models/picker.tsx:442 |
| model-picker.manage-providers | Manage Providers… | menu-item | settings | click | Opens [Settings window] on [Models settings page] | models/picker.tsx:332 |
| model-picker.close | (none) | shortcut | None | Escape, or click outside | Closes the menu | models/picker.tsx:244 |

## Model options submenu

Source: `apps/desktop/src/renderer/models/picker.tsx#ModelRow`
Opens from: "Edit" or ArrowRight on a row in [Model picker]
States: effort-and-modes (model has several levels and modes), no-effort (group hidden with one level), no-modes (switches hidden), default (Reset to Default disabled), changed (Reset to Default enabled), starred (item reads "Unstar")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| model-options.effort | Effort: Off, Minimal, Low, Medium, High, Extra High, Max, Ultra, Persistent (only those the model supports) | select | radio mark | click | Sets effort and chooses the model; submenu stays open; trigger detail updates | models/picker.tsx:470 |
| model-options.fast | Fast | toggle | None | click | Turns the mode on or off; shown when the model offers it | models/picker.tsx:487 |
| model-options.daybreak | Daybreak | toggle | None | click | Same as Fast | models/picker.tsx:487 |
| model-options.ultracode | Ultracode | toggle | None | click | Same as Fast | models/picker.tsx:487 |
| model-options.reset | Reset to Default | menu-item | None | click | Default effort, no modes; submenu stays open | models/picker.tsx:505 |
| model-options.star | Star / Unstar | menu-item | None | click | Adds the model to or removes it from "Starred"; hidden where the caller passes no star handler | models/picker.tsx:514 |

## Model preview card

Source: `apps/desktop/src/renderer/models/picker.tsx#ModelCard`
Opens from: hovering a row in [Model picker] for 600 ms; not shown while a row's options are open
States: with-limit ("{provider} · {limit} limit {n}% used"), without-limit (line hidden), with-effort ("{n} context window · {effort} effort"), harness ("Sets its own reasoning")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| model-card.view | {model name} | row | None | hover | Read-only; closes when the pointer leaves the row | models/picker.tsx:454 |

## Settings window

Source: `apps/desktop/src/renderer/settings/settings-app.tsx#SettingsApp`, `apps/desktop/src/renderer/settings/navigation.tsx#SettingsNavigation`
Opens from: Settings in the main window sidebar, app menu and menu bar item "Settings…" (Command+,), the chat search palette, the Nyte Code menu, the Nyte Code language indicator (Editor page), and provider links (Models page). Opens on the last page shown when none is asked for
States: loading (page body blank while an asked-for Extensions page waits for settings), page (sidebar, title bar, page), searching (flat result list), no-results ("No matching settings"), no-extensions (Extensions entry hidden when nothing is placed there), window-inactive (dimmed sidebar), server-running, server-update, server-starting, server-restarting, server-stopped (status under Nyte Server: "Running", "Update available", "Connecting…", "Restarting…", "Stopped"), no-back (Back disabled), no-forward (Forward disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| settings.search | Search Settings (placeholder and aria-label) | field | search | typing | Replaces the groups with matching pages, first one highlighted | settings/navigation.tsx:164 |
| settings.search-move | (none) | shortcut | None | ArrowDown, ArrowUp in the search field | Moves the highlight, wrapping | settings/navigation.tsx:105 |
| settings.search-open | (none) | shortcut | None | Enter in the search field | Opens the highlighted page and clears the search | settings/navigation.tsx:116 |
| settings.search-clear | (none) | shortcut | None | Escape in the search field | Clears the search and leaves the field | settings/navigation.tsx:95 |
| settings.nav-server | Nyte Server, with status line | row | Nyte app icon (`server` in search results) | click | Opens [Nyte Server settings page] | settings/navigation.tsx:128 |
| settings.nav-general | General | row | settings | click | Opens [General settings page] | settings/navigation.tsx:148 |
| settings.nav-appearance | Appearance | row | canvas-grid | click | Opens [Appearance settings page] | settings/navigation.tsx:148 |
| settings.nav-editor | Editor | row | code-brackets | click | Opens [Editor settings page] | settings/navigation.tsx:148 |
| settings.nav-models | Models | row | box-3d | click | Opens [Models settings page] | settings/navigation.tsx:148 |
| settings.nav-notifications | Notifications | row | bell | click | Opens [Notifications settings page] | settings/navigation.tsx:148 |
| settings.nav-usage | Usage | row | trending | click | Opens [Usage settings page] | settings/navigation.tsx:148 |
| settings.nav-extensions | Extensions | row | apps | click | Opens [Extensions settings page] | settings/navigation.tsx:148 |
| settings.back | Back (aria-label) | icon-button | chevron-left | click | Previous page | settings/settings-app.tsx:122 |
| settings.forward | Forward (aria-label) | icon-button | chevron-right | click | Next page | settings/settings-app.tsx:131 |
| settings.back-key | Back | shortcut | None | Command+[ on macOS, Alt+ArrowLeft elsewhere | Previous page | settings/settings-app.tsx:216 |
| settings.forward-key | Forward | shortcut | None | Command+] on macOS, Alt+ArrowRight elsewhere | Next page | settings/settings-app.tsx:216 |
| settings.drag-window | Title bar | drag | None | drag | Moves the window | settings/settings-app.tsx:75 |
| settings.close | Close Window (File menu), or the window close button | shortcut | None | Command+W / Ctrl+W | Hides the window; unsaved text and page history are dropped | apps/desktop/src/main/settings-menu.ts:17 |

## Models settings page

Source: `apps/desktop/src/renderer/settings/models.tsx#ModelsSettings`, `apps/desktop/src/renderer/settings/providers.tsx#ProvidersSettings`
Opens from: Models in [Settings window]; Manage Providers…, Add Provider, Set Up Provider and Sign In Again in the main window
States: loading (provider section absent), error ("Couldn’t load providers. Try again.", no button), provider-problems (warning notice "Provider {id} isn’t available. {message}"), no-providers (heading and Add Provider… only), all-added (Add Provider… disabled), web-search-hidden (server declares no search provider), web-search-keyed ("{provider} · API key saved"), web-search-unkeyed ("{provider} · No API key, rate limited"), secrets-counting (no description), no-secrets ("None saved for MCP servers and tools"), some-secrets ("{n} secrets for MCP servers and tools")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| models.add-provider | Add Provider… | button | plus | click | Opens [Add Provider dialog] | settings/providers.tsx:696 |
| models.provider | {provider name}, see [Provider row] | row | provider icon | none | One row per added provider, then harnesses, then ACP agents | settings/providers.tsx:659 |
| models.search-provider | Web search provider (aria-label), row "Web search" | select | chevron | click, options Exa, Tavily, Firecrawl, Parallel | Switches the provider; description and key button follow | settings/models.tsx:76 |
| models.search-key | Add Key… / Change Key… | button | None | click | Opens [Web search key dialog] | settings/models.tsx:87 |
| models.secrets | Manage…, row "Saved secrets" | button | None | click | Opens [Saved Secrets dialog] | settings/models.tsx:144 |

## Provider row

Source: `apps/desktop/src/renderer/settings/providers.tsx#ProviderRow`, `apps/desktop/src/renderer/settings/connection-list.tsx#ConnectionRow`
Opens from: listed on [Models settings page]
States: connected (detail "{n} models" or "{shown} of {n} models shown", plus "· {n} starred"), connected-no-models (harness detail "No models yet. Sign in inside {provider}"), environment (no controls; "Set up in models.json or the environment"), disconnected ("Sign in, or add an API key", "Add an API key to connect", "Sign in to connect" or the provider's description), recommended (badge "Recommended" while adding OpenCode Go or OpenCode), agent-external (ACP agent with no sign-in here: "Sign in from {provider} itself", no button), adding (just picked in the dialog, not yet connected), signing-in ("Waiting for the browser", "Waiting for approval", "Choose an option to continue", "Waiting for your answer"), cancelling ("Cancelling"), switched-off (harness or agent switch off), expanded (one of the panels below open)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| provider.connect | Connect Provider (ACP agents: Sign In) | button | None | click, one sign-in method | Browser method: opens the browser and [Provider sign-in panel]. API key only: toggles [API key form] | settings/providers.tsx:537 |
| provider.connect-menu | Connect Provider (ACP agents: Sign In) | button | chevron-down | click, several sign-in methods | Opens [Connect Provider menu] | settings/providers.tsx:513 |
| provider.cancel-adding | Cancel | button | None | click, while adding | Removes the row; the provider returns to [Add Provider dialog] | settings/providers.tsx:504 |
| provider.cancel-sign-in | Cancel | button | None | click, during a browser sign-in | Ends the sign-in and closes its panel | settings/providers.tsx:493 |
| provider.connection | Connected | button | status dot, chevron-down | click | Opens [Provider connection menu] | settings/connection-list.tsx:119 |
| provider.use | Use {provider} (aria-label) | toggle | None | click, harnesses and ACP agents | Offers or hides it in the composer; error toast "Couldn't switch {provider} on or off." | settings/providers.tsx:564 |
| provider.models | Models | button | chevron-right, chevron-down when open | click | Toggles [Provider models panel] | settings/providers.tsx:571 |

## Provider connection menu

Source: `apps/desktop/src/renderer/settings/connection-list.tsx#ConnectionMenu`, `apps/desktop/src/renderer/settings/providers.tsx#ProviderRow`
Opens from: Connected on [Provider row]
States: one-account (account name as a heading), several-accounts (radio list "Accounts"), agent (Sign Out only), loading (button spinner while switching or signing out), disabled (button disabled during a sign-in)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| provider-menu.account | {account name} | menu-item | radio mark | click | Switches the active account | settings/providers.tsx:420 |
| provider-menu.rename | Rename Account… | menu-item | pencil | click | Opens [Rename account form] | settings/providers.tsx:442 |
| provider-menu.add-sign-in | Sign In, or Sign In with {method} when there are several | menu-item | None | click, under "Add Account" | Opens the browser and [Provider sign-in panel] | settings/providers.tsx:457 |
| provider-menu.add-key | Add API Key… | menu-item | key | click, under "Add Account" | Opens [API key form] | settings/providers.tsx:462 |
| provider-menu.disconnect | Disconnect Provider (one account), Remove Account (several), Sign Out (ACP agent) | menu-item | None | click | Signs out at once, no confirmation; toast "Signed out of {provider}" | settings/providers.tsx:469 |

## Connect Provider menu

Source: `apps/desktop/src/renderer/settings/providers.tsx#ProviderRow`
Opens from: Connect Provider or Sign In on a disconnected [Provider row] with several methods
States: open

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| connect-menu.sign-in | Sign In, or Sign In with {method} | menu-item | None | click | Opens the browser and [Provider sign-in panel] | settings/providers.tsx:525 |
| connect-menu.add-key | Add API Key… | menu-item | key | click | Opens [API key form] | settings/providers.tsx:530 |

## Provider sign-in panel

Source: `apps/desktop/src/renderer/account/sign-in-panels.tsx#signInPanel`
Opens from: any browser sign-in on [Provider row] or Sign In in [MCP servers tab]; draws under the row
States: browser ("Nyte connects on its own once you sign in."), browser-with-code (message or "Sign in at {host}, then paste the code it shows or the address it ends on.", plus a field), device-code (code, link, copy button, optional instructions), choice ("Choose how to sign in" or the provider's message), prompt (provider's question and a field), secret-prompt (masked field), copied (checkmark), copy-failed ("Couldn’t copy the code. Select it and copy it yourself."), sending (button spinner), finishing ("Finishing sign-in…")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| sign-in.open-page | Open {host}, or Open Sign-In Page | link | None | click | Opens the sign-in page in the browser | account/sign-in-panels.tsx:210 |
| sign-in.code | Code or address (aria-label, or the provider's message); placeholder "Paste the code or address" | field | None | typing | Enables Finish Sign-In | account/sign-in-panels.tsx:225 |
| sign-in.finish | Finish Sign-In | button | None | click or Enter | Sends the code; shows "Finishing sign-in…"; failure toast "Couldn't send that. Try again." | account/sign-in-panels.tsx:134 |
| sign-in.device-link | {host and path}, after "Enter this code on" | link | None | click | Opens the verification page | account/sign-in-panels.tsx:42 |
| sign-in.copy-code | Copy Sign-In Code (aria-label) | icon-button | copy, then checkmark | click | Copies the code | account/sign-in-panels.tsx:57 |
| sign-in.choice | {option} | button | None | click | Sends the choice; the next step replaces the panel | account/sign-in-panels.tsx:160 |
| sign-in.prompt | {provider's message}, or What the sign-in asks for; placeholder from the provider or "Paste it here" | field | None | typing | Enables Continue | account/sign-in-panels.tsx:183 |
| sign-in.continue | Continue | button | None | click or Enter | Sends the answer | account/sign-in-panels.tsx:186 |
| sign-in.reveal | Show secret (aria-label) | icon-button | eye-slash, eye when shown | click, secret fields | Shows or hides the text | account/sign-in-panels.tsx:130 |

## API key form

Source: `apps/desktop/src/renderer/settings/providers.tsx#InlineForm`
Opens from: Add API Key…, Connect Provider when a key is the only method, or picking such a provider in [Add Provider dialog]
States: empty (Save API Key disabled), filled, saving (spinner, field and Cancel disabled), hint ("Stored on this Mac")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| api-key.field | API key (aria-label); placeholder "Paste your API key" | field | None | typing | Enables Save API Key | settings/providers.tsx:591 |
| api-key.reveal | Show API key (aria-label) | icon-button | eye-slash, eye when shown | click | Shows or hides the key | settings/providers.tsx:235 |
| api-key.save | Save API Key | button | None | click or Enter | Toast "Connected to {provider}", form closes, and [Provider models panel] opens if the provider was being added. Failure toast "Couldn't sign in to {provider}. Try again." | settings/providers.tsx:599 |
| api-key.cancel | Cancel | button | None | click | Closes the form; drops the row if it was being added | settings/providers.tsx:600 |

## Rename account form

Source: `apps/desktop/src/renderer/settings/providers.tsx#InlineForm`
Opens from: Rename Account… in [Provider connection menu]
States: unchanged (Save disabled), changed, saving (spinner)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| rename-account.field | {provider} account name (aria-label); placeholder "Account name" | field | None | typing | Enables Save | settings/providers.tsx:608 |
| rename-account.save | Save | button | None | click or Enter | Toast "Renamed account to {name}", form closes | settings/providers.tsx:615 |
| rename-account.cancel | Cancel | button | None | click | Closes the form | settings/providers.tsx:616 |

## Provider models panel

Source: `apps/desktop/src/renderer/settings/providers.tsx#ModelList`
Opens from: Models on a connected [Provider row]; opens by itself after a newly added provider connects
States: list (lead text "Pick a model from the composer’s model menu. Starred models show first"), filterable (field shown above 12 models), no-match (list blank, no message), model-hidden (dimmed name, star disabled), all-shown (button "Hide All"), some-hidden (button "Show All"), harness (context size not shown)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| provider-models.toggle-all | Show All / Hide All | button | None | click; needs two or more listed models | Shows every hidden model in the filtered list, or hides all but starred ones | settings/providers.tsx:108 |
| provider-models.filter | Filter {provider} models (aria-label); placeholder "Filter {n} models" | field | search | typing | Narrows the list | settings/providers.tsx:127 |
| provider-models.star | Star {model} / Unstar {model} (aria-label) | icon-button | star (outlined or filled) | click | Moves the model in or out of "Starred" in [Model picker] | settings/providers.tsx:155 |
| provider-models.show | Show {model} (aria-label) | toggle | None | click | Lists or hides the model in [Model picker]; hiding also removes the star | settings/providers.tsx:167 |

## Add Provider dialog

Source: `apps/desktop/src/renderer/settings/add-provider.tsx#AddProviderDialog`
Opens from: Add Provider… on [Models settings page]
States: groups ("Suggested", "All providers"), searching ("Suggested", "Providers"), no-match ("No provider matches “{query}”"), all-added ("Every provider is added.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| add-provider.search | Search providers (aria-label); placeholder "Add a provider…" | field | None | typing | Filters by name and ID; every word must match | settings/add-provider.tsx:74 |
| add-provider.pick | {provider}, description, and sign-in methods joined by "or" | row | provider icon | click or Enter | Closes and adds a [Provider row]; opens [API key form] when a key is the only method | settings/add-provider.tsx:53 |
| add-provider.move | Navigate (footer hint) | shortcut | keycaps ↑ ↓ | ArrowUp, ArrowDown | Moves the highlight | settings/add-provider.tsx:82 |
| add-provider.close | Close (footer hint) | shortcut | keycap esc | Escape | Closes | settings/add-provider.tsx:67 |

## Web search key dialog

Source: `apps/desktop/src/renderer/settings/models.tsx#WebSearchRow`
Opens from: Add Key… or Change Key… on [Models settings page]. Title "{provider} API key"
States: no-key (empty field, Save disabled), key-saved (placeholder "Saved", Remove shown), pending (fields disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| search-key.field | {provider} API key (aria-label) | field | None | typing | Enables Save | settings/server-settings.tsx:239 |
| search-key.reveal | Show {provider} API key (aria-label) | icon-button | eye-slash, eye when shown | click | Shows or hides the key | settings/server-settings.tsx:241 |
| search-key.save | Save | button | None | click or Enter | Saves, closes, row reads "API key saved" | settings/server-settings.tsx:251 |
| search-key.remove | Remove | button | None | click | Removes the key at once and closes; row reads "No API key, rate limited" | settings/server-settings.tsx:255 |

## Saved Secrets dialog

Source: `apps/desktop/src/renderer/settings/secrets.tsx#SavedSecretsSection`
Opens from: Manage… on [Models settings page]. Title "Saved Secrets", section "Saved for agents"
States: loading (heading only), empty ("No saved secrets"), list (name, lifetime, "Saved {date}"), expiring ("Deletes within an hour", "Deletes in {n} hours", "Deletes in {n} days"), permanent ("Never deletes" with a warning icon), removing (trash buttons disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| secrets.remove | Remove {name} (aria-label) | icon-button | trash | click | Deletes at once, no confirmation; the row goes | settings/secrets.tsx:76 |

## Nyte Server settings page

Source: `apps/desktop/src/renderer/settings/server.tsx#ServerSettings`, `apps/desktop/src/renderer/settings/server-card.tsx#ServerCard`
Opens from: Nyte Server in [Settings window], Server in the chat search palette
States: running ("Running for {uptime} · {version}"), update-available (extra row "A newer server comes with this version of Nyte", "Updating is optional"), starting ("Connecting…"), restarting ("Restarting…", buttons disabled), stopped ("Stopped", Start only, the rows below the card hidden except declared settings), web (no Start, Restart or Stop), tailscale-off (Remote Access hidden, "Tailscale", "Off"), tailscale-starting ("Starting…", loader), tailscale-needs-login ("Sign in to Tailscale", "Sign in to Tailscale to get an address."), tailscale-finish-login ("Finish signing in in your browser."), tailscale-signed-in ("Signed in to Tailscale", account), tailscale-running ("On your tailnet", host name), tailscale-stopped ("Stopped" in red, error text), address-pending ("Joining your tailnet…" or "Waiting for an HTTPS certificate…", loader), no-certificate ("No certificate" in amber, instructions for the admin console), address-ready (address, Copy, Pair Device…), tailscale-error (row "Tailscale" with the message), devices-loading ("Checking…"), devices-error (message), no-devices ("No paired devices"), devices (login, "Paired {date}", "Connected", "{n} connections" or "Not connected")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| server.details | Server Details (aria-label) | icon-button | circle-info | click; hidden when stopped | Opens [Server Details popover] | settings/server-card.tsx:108 |
| server.start | Start | button | None | click, when stopped | Starts the server; status follows | settings/server-card.tsx:208 |
| server.restart | Restart… | button | None | click | Opens [Server interruption question] | settings/server-card.tsx:220 |
| server.update | Update Server… | button | None | click, replaces Restart… when a newer server is bundled | Opens [Server interruption question] | settings/server-card.tsx:220 |
| server.stop | Stop… | button | None | click | Opens [Server interruption question] | settings/server-card.tsx:229 |
| server.name | Name | field | None | typing, then Enter or leaving the field | Renames the server for paired devices and the menu bar; empty text is ignored | settings/server.tsx:99 |
| server.copy-address | Copy, then Copied | button | copy, then checkmark | click, under "Remote Access" | Copies the address; failure toast "Couldn't copy the address. Select it and copy it yourself." | settings/server.tsx:137 |
| server.pair | Pair Device… | button | None | click | Opens [Pair a Device dialog] | settings/server.tsx:138 |
| server.tailscale-sign-in | Sign In… | button | None | click, when a sign-in URL is ready | Opens the Tailscale sign-in in the browser | settings/server.tsx:175 |
| server.tailscale-sign-out | Sign Out… | button | None | click | Opens [Sign out of Tailscale confirmation] | settings/server.tsx:186 |
| server.tailscale-serve | Serve over Tailscale | toggle | None | click | Turns Tailscale on or off; Remote Access appears or goes | settings/server.tsx:196 |
| server.unpair | Unpair… | button | None | click, per device | Opens [Unpair confirmation] | settings/server.tsx:312 |
| server.awake | Keep the Mac awake | select | chevron | click, options While agents work, Always on power adapter, Never (from the server; without the middle one on older servers) | Saves at once | settings/server.tsx:405 |
| server.snapshots | Keep run snapshots for | select | chevron | click, options 7, 14, 30, 90, 365 days plus the saved value | Saves at once | settings/server.tsx:419 |
| server.inline-ui | Inline UI in replies | toggle | None | click; drawn by [Declared setting rows] | Saves at once | settings/server-settings.tsx:90 |

## Server Details popover

Source: `apps/desktop/src/renderer/settings/server-card.tsx#ServerFacts`
Opens from: Server Details on [Nyte Server settings page]
States: basic (Version, Build, Home), developer (adds Socket and API when Developer mode is on), unknown (dash for a missing value), not-connected (API reads "Not connected")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| server-details.fact | Version, Build, Home, Socket, API | row | None | select text | Values can be selected and copied | settings/server-card.tsx:122 |
| server-details.close | (none) | shortcut | None | Escape, or click outside | Closes | settings/server-card.tsx:107 |

## Server interruption question

Source: `apps/desktop/src/main/server-question.ts#serverQuestion`
Opens from: Restart…, Update Server… or Stop… on [Nyte Server settings page], and Update Server… in [Server update toast]. A native message box
States: update ("Update the Nyte server?"), restart ("Restart the Nyte server?"), stop ("Stop the Nyte server?"), safe ("Chats pick up where they left off once it starts again.", confirm is default), loses-work (warning; names unsaved files, chats, subagents and terminals that end; Cancel is default), unknown-work (generic sentence when the server doesn't answer in 3 s)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| server-question.confirm | Update Server / Restart Server / Stop Server | button | None | click | Runs it; status reads "Restarting…" or "Stopped"; the main window shows [Server restart moon] and [Server restart toast] on a restart | apps/desktop/src/main/server-question.ts:40 |
| server-question.cancel | Cancel | button | None | click or Escape | Nothing changes | apps/desktop/src/main/server-question.ts:40 |

## Pair a Device dialog

Source: `apps/desktop/src/renderer/settings/pair-device.tsx#PairDeviceDialog`
Opens from: Pair Device… on [Nyte Server settings page]
States: opening (blank tile), code ("Open Nyte on a device in your tailnet and tap Scan QR code.", QR code, Mac name and address), address-pending ("Getting the address…"), expired ("This code expired. Show a new one to pair a device."), failed (error message, blank tile), request ("Pair it only if the device shows the same code.", device name, login, six-digit code; one card per device), answering (both answers disabled), paired (device icon with checkmark, device name, "Paired with this Mac")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| pair.copy-link | Copy Link, then Copied | button | copy, then checkmark | click | Copies the pairing link | settings/pair-device.tsx:250 |
| pair.new-code | Show New Code | button | refresh | click, expired or failed | Opens a new pairing window with a new code | settings/pair-device.tsx:246 |
| pair.accept | Pair | button | None | click | Shows the paired state | settings/pair-device.tsx:222 |
| pair.reject | Turn Away | button | None | click | Drops the request; back to the QR code | settings/pair-device.tsx:215 |
| pair.another | Pair Another | button | plus | click, after pairing | Back to a new QR code | settings/pair-device.tsx:168 |
| pair.done | Done | button | None | click | Closes and ends the pairing window | settings/pair-device.tsx:260 |

## Unpair confirmation

Source: `apps/desktop/src/renderer/settings/server.tsx#PairedDevices`
Opens from: Unpair… on [Nyte Server settings page]
States: confirm ("Unpair {device}?", "Its connections end, and it can't reach this Mac until you pair it again."), pending (spinner, Cancel and Escape disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| unpair.confirm | Unpair | button | None | click | Removes the device; failure toast "Couldn't unpair the device: {message}" | settings/server.tsx:331 |
| unpair.cancel | Cancel | button | None | click or Escape | Closes | settings/server.tsx:330 |

## Sign out of Tailscale confirmation

Source: `apps/desktop/src/renderer/settings/server.tsx#TailscaleSection`
Opens from: Sign Out… on [Nyte Server settings page]
States: confirm ("Sign out of Tailscale?", "This Mac leaves your tailnet and stops serving over Tailscale. Devices connected over Tailscale are disconnected.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| tailscale-sign-out.confirm | Sign Out | button | None | click | Closes and signs out | settings/server.tsx:212 |
| tailscale-sign-out.cancel | Cancel | button | None | click or Escape | Closes | settings/server.tsx:211 |

## General settings page

Source: `apps/desktop/src/renderer/settings/general.tsx#GeneralSettings`, `apps/desktop/src/renderer/settings/updates.tsx#UpdateCard`
Opens from: General in [Settings window]; the default page
States: update-loading (title "Nyte", no button), up-to-date ("Nyte is up to date", "Version {v} · Last checked {when}"), checking ("Checking for updates…", button disabled), unreachable ("Couldn't check for updates", message), downloading ("Downloading Nyte {v}…", "{n}%", button disabled), ready ("Nyte {v} is ready"), staged ("Nyte {v} is ready", "Built {when} from {commit}" with "with changes" for a dirty build), installing ("Restarting into Nyte {v}…", no button), download-failed ("Couldn't download Nyte {v}", message), updates-unavailable ("Nyte {v}", reason, no button), default-app-other ("{app} opens them now"), default-app-nyte ("Nyte opens them", no button), default-app-unavailable (row hidden), not-macos (default app row hidden), web (only the two switches and declared settings)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| general.check-updates | Check Now | button | None | click | Card shows checking, then the result | settings/updates.tsx:127 |
| general.restart-to-update | Restart to Update | button | None | click, when ready or staged | Restarts into the update; opens [Restart without saving question] first if files have unsaved changes | settings/updates.tsx:113 |
| general.channel | Channel | select | chevron | click, options Stable, Nightly | Switches the update channel | settings/updates.tsx:186 |
| general.auto-install | Install updates automatically | toggle | None | click; hidden when the app doesn't report it | Restarts Nyte for updates once its windows are hidden, minimized or closed | settings/updates.tsx:196 |
| general.open-in | Open folders and files in | select | chevron | click, options Nyte, Nyte Code | Saves at once | settings/general.tsx:95 |
| general.start-with | Start with | select | chevron | click, options Nyte, Nyte Code | Saves at once | settings/general.tsx:108 |
| general.default-app | Make Nyte Default, row "Default app for code and text files" | button | None | click | Row reads "Nyte opens them" and the button goes | settings/general.tsx:64 |
| general.confirm-remove-folder | Confirm before removing folders | toggle | None | click | The sidebar asks, or stops asking, before removing a folder | settings/general.tsx:130 |
| general.developer-mode | Developer mode | toggle | None | click | Adds Socket and API to [Server Details popover]; turns on debug tools | settings/general.tsx:135 |
| general.settle-after | Settle stopped chats after | select | chevron | click, options 1 day, 3 days, 7 days, 14 days, Never; drawn by [Declared setting rows] | Saves at once | settings/server-settings.tsx:109 |

## Restart without saving question

Source: `apps/desktop/src/main/dialogs.ts#mayDropChanges`
Opens from: Restart to Update or Restart Nyte while a file has unsaved changes. A native message box
States: warning ("Restart Nyte without saving?", "Files you changed in Nyte and haven't saved go back to how they were.")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| restart-unsaved.confirm | Restart Nyte | button | None | click | Drops the changes and restarts into the update | apps/desktop/src/main/dialogs.ts:23 |
| restart-unsaved.cancel | Cancel (default) | button | None | click, Enter or Escape | Nothing changes | apps/desktop/src/main/dialogs.ts:23 |

## Appearance settings page

Source: `apps/desktop/src/renderer/settings/appearance.tsx#AppearanceSettings`
Opens from: Appearance in [Settings window] or the chat search palette
States: preset (shared Accent and Contrast rows), custom (Light and Dark tabs instead), advanced-closed, advanced-open (opens by itself when tint or transparency was changed), reduce-transparency (slider disabled at Off, "Off while Reduce Transparency is on in macOS"), dock-icon-hidden (not macOS, or not reported), transparency-hidden (not macOS), base-adjusted ("Toned down so the window stays glass" and two variants), system-accent ("Follows the Mac’s accent color"), code-theme-imported (Remove shown)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| appearance.mode | Mode: System, Light, Dark | tab | None | click | Every window changes mode | settings/appearance.tsx:537 |
| appearance.dock-icon | Dock icon | select | chevron | click, options System, Day, Night | Dock icon changes | settings/appearance.tsx:791 |
| appearance.preset | Theme: Linear, Vercel, Nyte, Claude, Vesper | select | drawn thumbnail | click a tile, or arrow keys | Applies the preset to light and dark; drops a changed accent and contrast | settings/appearance.tsx:216 |
| appearance.preset-custom | Custom | select | plus until chosen, then thumbnail | click | Keeps the current colors and shows the custom controls | settings/appearance.tsx:231 |
| appearance.accent | Accent: Blue, Purple, Pink, Red, Orange, Yellow, Green, Graphite (aria-labels) | select | color dot | click | Changes the accent in both modes, keeps the preset | settings/appearance.tsx:261 |
| appearance.contrast | Contrast | slider | None | drag or arrow keys | Changes contrast in both modes | settings/appearance.tsx:523 |
| appearance.custom-mode | Custom theme mode: Light, Dark | tab | None | click | Edits that mode's base, accent and contrast; the window keeps its own mode | settings/appearance.tsx:560 |
| appearance.custom-base | Base color (aria-label) | field | color swatch | click | Opens the system color picker | settings/appearance.tsx:393 |
| appearance.custom-base-hex | Base color hex (aria-label) | field | None | typing, then Enter or leaving the field; Escape reverts | Applies a valid hex; reverts an invalid one | settings/appearance.tsx:394 |
| appearance.custom-eyedropper | Pick Base Color From Screen (aria-label) | icon-button | eyedropper | click; hidden without EyeDropper support | Starts the screen color picker | settings/appearance.tsx:396 |
| appearance.custom-accent | Accent: System, then the eight colors | select | color dot | click | Changes the accent for that mode | settings/appearance.tsx:465 |
| appearance.custom-accent-color | Custom accent color (aria-label) | field | plus until chosen, then color dot | click | Opens the system color picker | settings/appearance.tsx:485 |
| appearance.custom-contrast | Contrast | slider | None | drag or arrow keys | Changes contrast for that mode | settings/appearance.tsx:581 |
| appearance.advanced | Advanced | button | chevron | click | Expands or collapses Hue, Tint and Transparency | settings/appearance.tsx:600 |
| appearance.hue | Hue | slider | color swatch | drag or arrow keys | Changes the tint color; no visible change while Tint is 0 | settings/appearance.tsx:615 |
| appearance.tint | Tint | slider | None | drag or arrow keys | Moves the background toward the hue | settings/appearance.tsx:629 |
| appearance.transparency | Transparency | slider | None | drag or arrow keys | Changes window glass | settings/appearance.tsx:642 |
| appearance.ui-font | Interface font (aria-label) | select | chevron | click | Opens [Font menu] | settings/appearance.tsx:740 |
| appearance.ui-font-size | Interface font size (aria-label) | field | − and + buttons | click − or +, or type; 12 to 16 | Changes interface text size | settings/appearance.tsx:747 |
| appearance.code-font | Code font (aria-label) | select | chevron | click | Opens [Font menu] | settings/appearance.tsx:761 |
| appearance.code-font-size | Code font size (aria-label) | field | − and + buttons | click − or +, or type; 11 to 15 | Changes code text size | settings/appearance.tsx:768 |
| appearance.code-theme | Code theme (aria-label) | select | chevron | click | Opens [Code theme menu] | settings/code-theme.tsx:150 |
| appearance.code-theme-remove | Remove | button | None | click, when an imported theme is chosen | Deletes the imported theme at once; back to Same as Theme | settings/code-theme.tsx:184 |
| appearance.code-theme-import | Import… | button | None | click | Opens the system file picker (.json, .jsonc, .itermcolors); the theme is added and chosen for its own mode. Failure toast "Couldn't use {file}" | settings/code-theme.tsx:188 |
| appearance.full-width-chat | Full-width chat | toggle | None | click | Chat column fills the pane | settings/appearance.tsx:813 |
| appearance.pane-style | Pane Style: Comfortable, Compact | tab | canvas-grid, split-right | click | Comfortable draws panes as inset cards; Compact takes off the inset, gap, radius and shadow in every window | settings/panes.tsx:27 |
| appearance.pane-header | Pane Header (aria-label Pane header) | select | chevron | click, options Always show, Show on hover | Show on hover takes the header row off chat panes; the title and actions fade in as pills under the pointer | settings/panes.tsx:44 |

## Font menu

Source: `apps/desktop/src/renderer/settings/font-family-select.tsx#FontFamilySelect`
Opens from: Interface font or Code font on [Appearance settings page]
States: loading ("Loading fonts…"), built-in-only (no heading), installed (heading "All Fonts" for interface, "Monospace" for code), capped (30 fonts, plus the chosen one), no-match ("No fonts match “{query}”")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| font-menu.search | Search fonts (placeholder and aria-label) | field | search | typing | Narrows the list | settings/font-family-select.tsx:142 |
| font-menu.search-clear | (no label) | icon-button | close | click | Clears the search | packages/ui/src/select.tsx:433 |
| font-menu.pick | {font}, drawn in that font. Interface: Inter, System UI. Code: System Mono, JetBrains Mono. Then installed fonts | menu-item | None | click or Enter | Applies the font and closes | settings/font-family-select.tsx:157 |

## Code theme menu

Source: `apps/desktop/src/renderer/settings/code-theme.tsx#CodeThemeRow`
Opens from: Code theme on [Appearance settings page]
States: light (light themes only), dark (dark themes only), with-imported (group "Imported" shown)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| code-theme-menu.follow | Same as Theme | menu-item | None | click | Code follows the app theme | settings/code-theme.tsx:163 |
| code-theme-menu.imported | {imported theme}, under "Imported" | menu-item | None | click | Applies it; Remove appears | settings/code-theme.tsx:163 |
| code-theme-menu.built-in | Under "Built-in". Light: Pierre Light, GitHub Light, Catppuccin Latte, Solarized Light. Dark: Pierre Dark, GitHub Dark, Dracula, Catppuccin Mocha, Nord, Tokyo Night | menu-item | None | click | Applies it for the current mode | settings/code-theme.tsx:163 |

## Usage settings page

Source: `apps/desktop/src/renderer/settings/usage-settings.tsx#UsageSettings`, `apps/desktop/src/renderer/settings/limits.tsx#LimitCards`
Opens from: Usage in [Settings window] or the chat search palette. Scope line "Every chat this server ran, from any device."
States: loading (skeleton spend card, "Reading local history…" for screen readers), error ("Couldn't read usage", message, Refresh Usage), stale (notice "Showing the last good read, from {time}. {message}"), refreshing (range changed, old figures dimmed), empty-ever ("No usage yet", "Start a chat in Nyte and its spend shows up here."), empty-range ("Nothing in the last {n} days", "Earliest recorded usage: {date}.", Show All Time), priced (cost figures, Measure tabs), unpriced (tokens only, Measure hidden, "Saved by cache" becomes "Models"), forecast ("On pace for {amount} by {date}"), change (up or down arrow and percent against the prior period), model-pinned (pin icon, name, Clear Focus), chart-pointed (tooltip and cursor), no-prices (Token Rate shows "No prices for these models"), low-cache (amber "Low"), no-limits (plan cards hidden), limits (one card per account), limit-warning (70% and up, warning icon), limit-danger (90% and up, warning icon), limits-empty ("No limits reported."), rows-collapsed (first 6), rows-expanded

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| usage.range | Usage range: 7 days, 30 days, 90 days, All time (title bar) | tab | None | click | Re-reads usage for the range; default 30 days, kept between visits | settings/usage-settings.tsx:85 |
| usage.refresh | Refresh Usage | button | None | click, in the error, stale and empty-ever states | Reads again | settings/usage-settings.tsx:148 |
| usage.show-all-time | Show All Time | button | None | click, empty range | Range becomes All time | settings/usage-settings.tsx:193 |
| usage.spend-hover | Running total over {range} (aria-label) | gesture | None | pointer move over the spend line | Tooltip: day, Running total, That day | settings/usage-spend.tsx:166 |
| usage.spend-keys | Running total over {range} | shortcut | None | ArrowLeft, ArrowRight, Home, End when focused | Moves the reading by day | settings/usage-parts.tsx:53 |
| usage.limits-refresh | Refresh Plan Limits (aria-label) | icon-button | refresh | click, first limit card | Re-reads limits; no message on failure | settings/limits.tsx:109 |
| usage.limit-reset | {time left}, such as "2h 5m" | row | None | hover or focus | Tooltip "Resets {weekday, time}" | settings/limits.tsx:186 |
| usage.measure | Measure: Cost, Tokens | tab | None | click | Spend card, chart, cards and rows switch unit | settings/usage-settings.tsx:226 |
| usage.grain | Grain: Daily, Weekly | tab | None | click | Regroups the chart; default Weekly past 120 days | settings/usage-settings.tsx:233 |
| usage.chart-hover | Spend per {day or week} by model, or Tokens per … (aria-label) | gesture | None | pointer over a column or layer | Tooltip with total and models; highlights that model everywhere | settings/usage-models.tsx:274 |
| usage.chart-keys | Spend per {day or week} by model | shortcut | None | ArrowLeft, ArrowRight, Home, End when focused | Moves the reading by column | settings/usage-parts.tsx:53 |
| usage.top-model | {rank} {model}, amount, share, "{n} chats · {n}% cache" | button | model vendor icon, pin when pinned | click | Pins or unpins the model across charts and tables; hover or focus highlights it | settings/usage-models.tsx:420 |
| usage.clear-focus | Clear Focus | button | pin (beside the name) | click | Unpins the model | settings/usage-parts.tsx:180 |
| usage.detail | Per model: Chat Cost, Token Rate, Cache | tab | None | click | Switches the table; heading reads "Chat cost", "Token rate" or "Cache" | settings/usage-settings.tsx:244 |
| usage.model-row | {model}, {value} {measure} | button | pin when pinned, warning when low | click | Pins or unpins the model; hover or focus shows a tooltip with the figures | settings/usage-tables.tsx:371 |
| usage.split | Split by: Folders, Chats, under "Where it went" | tab | None | click | Switches the rows; kept between visits | settings/usage-settings.tsx:259 |
| usage.show-all | Show All {n} / Show Fewer | button | None | click, more than 6 rows | Expands or collapses the rows | settings/usage-tables.tsx:529 |

## Notifications settings page

Source: `apps/desktop/src/renderer/settings/notifications.tsx#NotificationsSettings`
Opens from: Notifications in [Settings window]
States: ready, blank (nothing drawn while settings load, fail to load, or the server declares none), partial (rows the server doesn't declare are hidden)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| notifications.waiting | Needs you, under "Notify Me When a Chat" | toggle | None | click | Saves at once | settings/notifications.tsx:88 |
| notifications.failed | Fails | toggle | None | click | Saves at once | settings/notifications.tsx:88 |
| notifications.done | Finishes | toggle | None | click | Saves at once | settings/notifications.tsx:88 |
| notifications.subagents | Include subagent chats | toggle | None | click | Saves at once | settings/notifications.tsx:109 |
| notifications.dock | Badge the Dock icon | toggle | None | click | Saves at once; also controls the Dock bounce | settings/notifications.tsx:116 |

## Editor settings page

Source: `apps/desktop/src/renderer/settings/editor.tsx#EditorSettings`
Opens from: Editor in [Settings window], or the language indicator in the Nyte Code status bar
States: ready

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| editor.line-numbers | Line numbers | toggle | None | click | Applies in open editors; on by default | settings/editor.tsx:9 |
| editor.word-wrap | Word wrap | toggle | None | click | Applies in editors and chat code blocks; on by default | settings/editor.tsx:10 |
| editor.inlay-hints | Inline type hints | toggle | None | click | Shows or hides the language server's parameter names and inferred types in the code; on by default | settings/editor.tsx:26 |
| editor.outline | Outline | toggle | None | click | Shows or hides symbols beside the editor; on by default | settings/editor.tsx:15 |
| editor.git-blame | Git blame | toggle | None | click | Shows or hides who last changed the current line; off by default | settings/editor.tsx:20 |
| editor.confirm-delete | Confirm before deleting files | toggle | None | click | Nyte Code asks, or stops asking, before deleting; on by default | settings/editor.tsx:25 |

## Extensions settings page

Source: `apps/desktop/src/renderer/settings/server-settings.tsx#ServerSettingGroups`
Opens from: Extensions in [Settings window], shown only when a setting has no other page
States: groups (one titled section per extension or section name), hidden (no such settings)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| extensions.setting | {setting title}, see [Declared setting rows] | row | None | none | One row per declared setting | settings/server-settings.tsx:47 |

## Declared setting rows

Source: `apps/desktop/src/renderer/settings/server-settings.tsx#ServerSetting`
Opens from: the end of the General, Appearance, Models, Notifications and Nyte Server pages, and all of [Extensions settings page]. Title and description come from the server or extension
States: ready, unchanged (Save disabled), invalid-number (Save disabled), secret-saved (placeholder "Saved", Remove shown), pending (every field in the page's declared groups disabled), no-choices (select disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| declared.switch | {setting title} (aria-label) | toggle | None | click | Saves at once; failure toast "Couldn't change the setting." | settings/server-settings.tsx:90 |
| declared.choice | {setting title} (aria-label) | select | chevron | click | Saves at once | settings/server-settings.tsx:109 |
| declared.multiple | {choice title} | toggle | None | click, any number on | Saves at once | settings/server-settings.tsx:137 |
| declared.text | {setting title} (aria-label) | field | None | typing | Enables Save | settings/server-settings.tsx:169 |
| declared.number | {setting title} (aria-label) | field | None | typing | Enables Save when valid | settings/server-settings.tsx:206 |
| declared.secret | {setting title} (aria-label) | field | None | typing | Enables Save | settings/server-settings.tsx:239 |
| declared.secret-reveal | Show {setting title} (aria-label) | icon-button | eye-slash, eye when shown | click | Shows or hides the text | settings/server-settings.tsx:241 |
| declared.save | Save | button | None | click or Enter | Saves the field | settings/server-settings.tsx:178 |
| declared.secret-remove | Remove | button | None | click | Removes the secret at once | settings/server-settings.tsx:255 |

## Customize

Source: `apps/desktop/src/renderer/customize/customize.tsx#CustomizeSurface`
Opens from: Customize in the main window sidebar or the chat search palette; replaces the chat panes
States: mcp (MCP servers tab, default), skills (Skills tab), counts (number beside each tab, follows the search), needs-attention (dot on MCP servers when a server failed or needs sign-in), editor-open (a skill open in the workbench beside the page)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| customize.close | Close Customize (aria-label) | icon-button | x | click | Back to the chat panes | customize/customize.tsx:118 |
| customize.tab-mcp | MCP servers {count} | tab | attention dot | click | Shows [MCP servers tab] | customize/customize.tsx:135 |
| customize.tab-skills | Skills {count} | tab | None | click | Shows [Skills tab] | customize/customize.tsx:135 |
| customize.search | Search Customize (aria-label); placeholder "Search" | field | search | typing | Filters both tabs | customize/customize.tsx:157 |
| customize.add-server | Add Server | button | plus | click, MCP servers tab; disabled until the list loads | Opens [MCP server dialog] | customize/customize.tsx:168 |
| customize.new-skill | New Skill | button | plus | click, Skills tab; disabled reason "Nyte doesn't know where to save it." | Opens [New Skill dialog] | customize/customize.tsx:178 |
| customize.toggle-workbench | (none) | shortcut | None | Command+Option+B on macOS, Ctrl+Alt+B elsewhere, once a skill has been opened | Shows or hides the workbench | workbench/commands.ts:32 |

## MCP servers tab

Source: `apps/desktop/src/renderer/customize/mcp.tsx#McpServersTab`
Opens from: MCP servers in [Customize]
States: loading (three skeleton rows), error ("Couldn’t load MCP servers.", message, Try Again), empty ("No MCP servers yet.", "An MCP server gives every chat more tools, such as your issue tracker or a database."), no-match ("No MCP servers match “{query}”"), connected ("{n} tools"), starting ("Starting…"), off ("Off", dimmed name), needs-sign-in (Sign In), signing-in (Cancel, [Provider sign-in panel] below), cancelling (spinner), failed ("Couldn’t start: {error}" for a command, "Couldn’t connect: {error}" for a URL)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| mcp.retry | Try Again | button | None | click, error state | Reads both lists again | customize/customize.tsx:201 |
| mcp.sign-in | Sign In | button | None | click | Opens the browser and [Provider sign-in panel] | customize/mcp.tsx:125 |
| mcp.cancel-sign-in | Cancel | button | None | click | Ends the sign-in | customize/mcp.tsx:114 |
| mcp.edit | Edit | button | None | click; shown on row hover, or always in the failed notice | Opens [MCP server dialog] filled in | customize/mcp.tsx:138 |
| mcp.enabled | {server name} (aria-label) | toggle | None | click | Turns the server on or off; failure toast "Couldn't turn {name} on" or "off" | customize/mcp.tsx:144 |
| mcp.reconnect | Reconnect | button | None | click, failed state | Tries again; failure toast "Couldn't reconnect {name}" | customize/mcp.tsx:162 |

## MCP server dialog

Source: `apps/desktop/src/renderer/customize/mcp-dialog.tsx#McpServerDialog`
Opens from: Add Server in [Customize], or Edit in [MCP servers tab]. Title "Add Server" or "Edit {name}"
States: add (Name shown, submit "Add Server"), edit (no Name, Remove… shown, submit "Save"), command (Command and Environment), url (URL and Headers), invalid (submit disabled; its title gives the reason, such as "Give the server a name." or "There's already a server named {name}."), saving (spinner, Cancel and Escape disabled), failed (error text above the footer)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| mcp-dialog.name | Name; placeholder "linear" | field | None | typing | Names the server | customize/mcp-dialog.tsx:170 |
| mcp-dialog.transport | Runs as: Command, URL | tab | None | click | Swaps the fields below; default Command | customize/mcp-dialog.tsx:183 |
| mcp-dialog.command | Command; placeholder "npx -y @sentry/mcp-server" | field | None | typing | Command line, split into arguments on save | customize/mcp-dialog.tsx:203 |
| mcp-dialog.url | URL; placeholder "https://mcp.linear.app/mcp" | field | None | typing | Needs http or https | customize/mcp-dialog.tsx:225 |
| mcp-dialog.env-name | Variable {n} name (aria-label); placeholder "NAME" | field | None | typing | Rows without a name are dropped on save | customize/mcp-dialog.tsx:71 |
| mcp-dialog.env-value | Variable {n} value (aria-label); placeholder "Value" | field | None | typing | Sets the value | customize/mcp-dialog.tsx:81 |
| mcp-dialog.env-remove | Remove variable {name or n} (aria-label) | icon-button | close | click | Drops the row | customize/mcp-dialog.tsx:91 |
| mcp-dialog.env-add | Add Variable | button | None | click | Adds an empty row | customize/mcp-dialog.tsx:100 |
| mcp-dialog.header-name | Header {n} name (aria-label); placeholder "Authorization" | field | None | typing | Rows without a name are dropped on save | customize/mcp-dialog.tsx:71 |
| mcp-dialog.header-value | Header {n} value (aria-label); placeholder "Value" | field | None | typing | Sets the value | customize/mcp-dialog.tsx:81 |
| mcp-dialog.header-remove | Remove header {name or n} (aria-label) | icon-button | close | click | Drops the row | customize/mcp-dialog.tsx:91 |
| mcp-dialog.header-add | Add Header | button | None | click | Adds an empty row | customize/mcp-dialog.tsx:100 |
| mcp-dialog.tools | Tools: From Scripts, Directly | tab | None | click | Sets how agents call its tools; default From Scripts | customize/mcp-dialog.tsx:247 |
| mcp-dialog.remove | Remove… | button | None | click, edit only | Opens [Remove MCP server confirmation] | customize/mcp-dialog.tsx:272 |
| mcp-dialog.cancel | Cancel | button | None | click or Escape | Closes without saving | customize/mcp-dialog.tsx:277 |
| mcp-dialog.save | Add Server / Save | button | None | click or Enter | Saves and closes; the row appears or changes | customize/mcp-dialog.tsx:278 |

## Remove MCP server confirmation

Source: `apps/desktop/src/renderer/customize/mcp-dialog.tsx#McpServerDialog`
Opens from: Remove… in [MCP server dialog]
States: confirm ("Remove {name}?", "Nyte stops it, and its tools leave every chat."), pending (spinner, Cancel disabled), failed (this dialog stays open unchanged; the error is drawn in the dialog behind it)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| mcp-remove.confirm | Remove | button | None | click | Removes the server and closes both dialogs | customize/mcp-dialog.tsx:298 |
| mcp-remove.cancel | Cancel | button | None | click or Escape | Back to [MCP server dialog] | customize/mcp-dialog.tsx:299 |

## Skills tab

Source: `apps/desktop/src/renderer/customize/skills.tsx#SkillsTab`
Opens from: Skills in [Customize]
States: loading (three skeleton rows), error ("Couldn’t list skills.", message, Try Again), empty ("No skills here or in your home folder yet.", "A skill is a folder with a SKILL.md in .nyte/skills, .agents/skills or .gemini/skills."), no-match ("No skills match “{query}”"), groups ("This folder", "Home", "Extension", each with its path), untrusted-folder ("Chats here don’t get this skill until you trust this folder.", or "these {n} skills"), web (Reveal hidden)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| skills.retry | Try Again | button | None | click, error state | Reads both lists again | customize/customize.tsx:225 |
| skills.open | {skill name}, description, and "Open SKILL.md" on hover | row | None | click | Opens SKILL.md in the workbench editor beside the page | customize/skills.tsx:45 |
| skills.menu | {skill name} | row | None | right-click | Opens [Skill context menu] | customize/skills.tsx:42 |
| skills.reveal-group | Reveal in Finder (Windows: Reveal in File Explorer; Linux: Open Containing Folder) | button | None | click, group heading | Shows the folder in the file manager | customize/skills.tsx:190 |
| skills.trust | Trust Folder | button | None | click | Trusts the folder and the notice goes; failure toast "Couldn't trust this folder" | customize/skills.tsx:118 |

## Skill context menu

Source: `apps/desktop/src/renderer/customize/skills.tsx#SkillRow`
Opens from: right-click on a row in [Skills tab]; aria-label "{skill} actions"
States: desktop, web (Reveal hidden)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| skill-menu.open | Open in Editor | context-item | None | click | Opens SKILL.md in the workbench editor | customize/skills.tsx:64 |
| skill-menu.reveal | Reveal in Finder (Windows: Reveal in File Explorer; Linux: Open Containing Folder) | context-item | None | click | Shows the file in the file manager | customize/skills.tsx:68 |
| skill-menu.copy-path | Copy Path | context-item | None | click | Copies the path; no confirmation shown | customize/skills.tsx:72 |
| skill-menu.trash | Move to Trash… | context-item | None | click | Opens [Move skill to Trash confirmation] | customize/skills.tsx:79 |

## Move skill to Trash confirmation

Source: `apps/desktop/src/renderer/customize/skills.tsx#SkillsTab`
Opens from: Move to Trash… in [Skill context menu]
States: confirm ("Move {skill} to the Trash?", "Its folder, {path}, goes to the Trash, where you can put it back from."), pending (spinner, Cancel disabled)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| skill-trash.confirm | Move to Trash | button | None | click | Moves the folder and the row goes; failure toast "Couldn't move {skill} to the Trash" | customize/skills.tsx:210 |
| skill-trash.cancel | Cancel | button | None | click or Escape | Closes | customize/skills.tsx:205 |

## New Skill dialog

Source: `apps/desktop/src/renderer/customize/skill-dialog.tsx#NewSkillDialog`
Opens from: New Skill in [Customize]
States: empty (submit disabled), invalid-name ("Use lowercase letters, digits and hyphens, like release-notes." or "Keep the name to 64 characters."), one-place (Save in hidden), two-places, path-preview ("{place}/{name}/SKILL.md"), creating (spinner, Cancel and Escape disabled), conflict ("There's already a skill named {name} there."), failed (error message)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| new-skill.name | Name; placeholder "release-notes" | field | None | typing | Updates the path preview | customize/skill-dialog.tsx:99 |
| new-skill.description | When to use it; placeholder "Write release notes from the commits since the last tag." | field | None | typing | Becomes the skill's description | customize/skill-dialog.tsx:121 |
| new-skill.place | Save in: This Folder, Home | tab | None | click | Updates the path preview | customize/skill-dialog.tsx:134 |
| new-skill.cancel | Cancel | button | None | click or Escape | Closes | customize/skill-dialog.tsx:163 |
| new-skill.create | Create and Open | button | None | click, or Enter in Name | Writes SKILL.md, closes, opens it in the workbench editor | customize/skill-dialog.tsx:164 |

## App update toast

Source: `apps/desktop/src/renderer/update/update-toasts.tsx#UpdateToasts`
Opens from: an update becoming ready while the main window is open
States: ready ("Nyte {version} is ready", "Your chats and terminals keep running."; stays until dismissed), failed (toast "Couldn't restart Nyte: {message}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| update-toast.restart | Restart Nyte | button | None | click | Restarts into the update; opens [Restart without saving question] first if files have unsaved changes | update/update-toasts.tsx:43 |
| update-toast.dismiss | Dismiss notification (aria-label) | icon-button | close | click | Closes the toast | packages/ui/src/toast.tsx:314 |

## Server update toast

Source: `apps/desktop/src/renderer/update/server-update.ts#offerServerUpdate`
Opens from: an action the running server is too old to do
States: warning ("The Nyte server needs an update", "The one that's running can't do this yet."; stays until dismissed), web (no action), failed (toast "Couldn't update the server: {message}")

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| server-toast.update | Update Server… | button | None | click | Opens [Server interruption question] | update/server-update.ts:35 |
| server-toast.dismiss | Dismiss notification (aria-label) | icon-button | close | click | Closes the toast | packages/ui/src/toast.tsx:314 |

## Server restart toast

Source: `apps/desktop/src/renderer/update/update-toasts.tsx#UpdateToasts`
Opens from: the server restarting, from any window or the menu bar
States: restarting ("Restarting the server…", loading icon, stays), back ("The server is back", 2.5 s), cleared (closes without a message when the server returns still outdated)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| restart-toast.dismiss | Dismiss notification (aria-label) | icon-button | close | click | Closes the toast; the restart goes on | packages/ui/src/toast.tsx:314 |

## Server restart moon

Source: `apps/desktop/src/renderer/update/moon-phase.tsx#MoonPhase`
Opens from: the server restarting while the main window is visible. A full-window overlay below toasts; clicks pass through
States: pausing (shadow covers more as running chats pause), dark (connection lost), back (shadow leaves, then the overlay goes), reduced-motion (plain fade), light, dark-mode (two shadow colors)

| ID | Control | Kind | Icon | Trigger | Result | Source |
|---|---|---|---|---|---|---|
| moon.view | None (aria-hidden canvas) | row | None | none | Read-only animation; ends if the window is hidden | update/moon-phase.tsx:187 |

## Not reachable

- `apps/desktop/src/renderer/settings/rows.tsx#SettingsSection`: the `preview`, `note` and `actions` slots. No page passes them.
- `apps/desktop/src/renderer/settings/connection-list.tsx#ConnectionStatus`: tone `off`. Nothing uses it.
- `apps/desktop/src/renderer/settings/placement.ts#drawnByPage`: `terminal.theme` is kept out of the declared rows, but no page draws it. A server that declares it would show nothing. The current server doesn't.
- `apps/desktop/src/renderer/theme/appearance-store.ts#preferences`: `pointerCursors` is stored but has no control.
- `apps/desktop/src/renderer/settings/pages.tsx#SETTINGS_PAGES`: the Extensions page has no body of its own; its rows all come from [Declared setting rows].
- `apps/desktop/src/renderer/settings/sections.ts#sectionPage`: the names themes, chats, developer, agents, providers, secrets and updates are not pages. They redirect to Appearance, General or Models.

## Open questions

- Enter on the highlighted row in [Model picker] should choose the model, as a click does. The handler covers it only if the menu reports Enter as a trigger press, and no test covers it.
- A preset's Accent row has no System color and no custom color, and no way back to the preset's own accent except choosing the preset again. Is that intended?
- "Move to Trash…" is offered for skills in the "Extension" group too. Should it be?
- The provider list has no message for a filter with no matches, and the Notifications page is blank when settings fail to load. Should the designs add those states?
