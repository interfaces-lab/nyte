# Third-party notices

Parts of this repository are ported from or derived from other projects. This
file lists the upstream projects and their licenses. The dependencies below
include MIT, Apache-2.0,
the MCP client's licensing-transition notice, the SIL Open Font License for
the bundled typefaces, and the proprietary Iconists license used by Central
Icons.

MIT notices are reproduced in full under each entry. The Apache License 2.0
covers several entries, so its full text appears once in the appendix at the
end of this file and those entries reference it there.

## shadcn/ui

- Repository: https://github.com/shadcn-ui/ui
- What: the Message, Bubble, Marker, Attachment, MessageScroller and Questionnaire
  component contracts and composition in `packages/ui` are adapted from commit
  `d75a96ab781f3d659be1ad287347d5887ce9f2fc`.
- Package: `@shadcn/react` 0.3.1 supplies the headless scrolling and questionnaire behavior.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## pi (`earendil-works/pi`)

- Repository: https://github.com/earendil-works/pi
- What: the agent loop, provider adapters, auth and OAuth flows, schema types,
  and assorted runtime utilities across `packages/ai`, `packages/core`,
  `packages/schema`, `packages/tui`, and `packages/plugin` are ported from pi.
- Packages: `@earendil-works/pi-mcp` 1.0.0 and
  `@earendil-works/pi-codemode` 1.0.0 supply the MCP client and QuickJS
  executor. Tool discovery and code-mode integration are adapted from commit
  `86dfceec402ad77e563bf4feab5f26c42d5f5db6`.
- `packages/agent` depends on `@earendil-works/pi-codemode` 1.10.0 for the
  codemode extension's QuickJS sandbox and its discovery globals (`api()`,
  `searchTools()`, `describeTool()`, `describeNamespace()`). The worker's
  build bundles the package's sandbox thread as `codemode-worker.cjs`.
- `packages/agent` depends on `@earendil-works/pi-mcp` 1.10.0 for its MCP
  client: the stdio and Streamable HTTP transports, and OAuth sign-in and
  token refresh (`packages/agent/src/extensions/mcp.ts` and `mcp-oauth.ts`).
- BM25 tool search (`tool_search`, `searchTools()`), tool namespaces with
  `describeNamespace()`, the budgeted codemode listing and the one-line MCP
  server summary (`packages/plugin/src/tool-search.ts`,
  `packages/plugin/src/codemode.ts`, `packages/core/src/builtins/mcp.ts`) are
  ported from commit `d5b3de22d0e24a3e9c38a9410d3329b099717283`.
- Transcript reconciliation, checkpoint instruction snapshots, provider system
  updates, and cache warming are ported from the 1.0.0 release commit
  `a13d35a742c6ef8462812a28fbe1d8c8b7431c32`.
- Fitting images to model limits (`packages/core/src/agent/images.ts` and
  `packages/host/src/images`) is ported from `@earendil-works/pi-durable`'s
  images at commit `73f8de80bc87021375f8b525292ac07492253002`.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2025 Mario Zechner

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## quickjs-wasi

- Repository: https://github.com/vercel-labs/quickjs-wasi
- Package: `quickjs-wasi` 3.6.2
- What: Pi code mode runs JavaScript in the packaged QuickJS WebAssembly engine.
  The worker's build ships its `quickjs.wasm` beside the worker.

```text
MIT License

Copyright (c) 2026 Vercel, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Photon (`silvia-odwyer/photon`)

- Repository: https://github.com/silvia-odwyer/photon
- Package: `@silvia-odwyer/photon` 0.3.3
- What: the host decodes, orients, scales and re-encodes images for the model
  with Photon's WebAssembly build.

License: Apache License 2.0, reproduced in the appendix below. Copyright 2023
Silvia O'Dwyer.

## Pierre

- Repository: https://github.com/pierrecomputer/pierre
- Packages: `@pierre/diffs` 1.7.3, `@pierre/trees` 1.3.0, `@pierre/theme`
  2.1.0, `@pierre/highlights` 0.7.0 and `@pierre/words` 0.3.0, with
  `@pierre/theming` 1.0.2 pulled transitively by the diff renderer.
- What: the desktop app uses `@pierre/diffs` as a lazy leaf renderer for
  unified patches and uses `@pierre/trees` only for its complete file-icon
  resolver and sprite. The TUI's palettes (`packages/tui/src/lib/theme.ts`) take
  their colors from `@pierre/theme`'s roles and their diff row fills from
  `@pierre/diffs`' stylesheet. Nyte core remains the source of change, VCS,
  file, and session identity; Pierre does not own application state or the
  workbench composition.
- Ported: the chat panes' size rules (`packages/app/src/panes/piecewise.ts`,
  `packages/app/src/panes/divide.ts`) and their separator drag, which pushes
  past a pane at its minimum size, are adapted from the unreleased
  `@pierre/layouts` on the `necolas/layout` branch at commit
  `a745a6171d256822f895a06d5a3f0fdafda77d58`.

License: Apache License 2.0, reproduced in the appendix below. Copyright 2025
Pierre Computer Company. The license text is also distributed in each package.

`@pierre/trees` includes the following upstream notice:

> This project includes some code derived from
> [@headless-tree/core](https://github.com/lukasbach/headless-tree). The initial
> version used `headless-tree` as the underlying tree implementation. Pierre
> later wrote its own core, while retaining ideas including drag and drop and
> the general list approach to rendering.

The corresponding license notice is:

```text
MIT License

Copyright (c) 2023 Lukas Bach

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Central Icons

- Homepage: https://iconists.co/central
- Packages: `@central-icons-react/round-outlined-radius-2-stroke-1.5` and
  `@central-icons-react/round-filled-radius-2-stroke-1.5` 1.1.318
- What: the desktop icon leaf maps Nyte semantic icon names to Central's React
  glyphs. No icon SVG source is copied into Nyte source files.

License: the proprietary Iconists License Agreement distributed as the
package's `LICENSE.md` and published at https://iconists.co/license. Its seat,
redistribution, extraction, and 300-icons-per-style terms apply.

## dnd kit

- Repository: https://github.com/clauderic/dnd-kit
- Package: `@dnd-kit/core` 6.3.1
- What: the desktop sidebar uses dnd kit for accessible session dragging,
  drag overlays, and pane drop targets. Nyte retains ownership of pane layout
  and drop-placement semantics.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2021, Claudéric Demers

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Model Context Protocol TypeScript SDK

- Repository: https://github.com/modelcontextprotocol/typescript-sdk
- Package: `@modelcontextprotocol/sdk` 1.30.0
- What: local MCP server test fixtures use the SDK. Production MCP connections
  use `@earendil-works/pi-mcp`, whose SDK-derived code retains the additional
  notice below.

License: the package declares MIT in `package.json`. Its distributed `LICENSE`
records the MCP project's transition to Apache License 2.0, with contributions
whose relicensing consent has not been obtained remaining under MIT. The
complete applicable license text is distributed with the installed package and
published in the package repository.

Pi MCP distributes the following notice for its SDK-derived code:

```text
MIT License

Copyright (c) 2024 Anthropic, PBC

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Agent Client Protocol (`agentclientprotocol/typescript-sdk`, `agentclientprotocol/registry`)

- Repositories: https://github.com/agentclientprotocol/typescript-sdk and
  https://github.com/agentclientprotocol/registry
- Package: `@agentclientprotocol/sdk` 1.9.0
- What: the ACP model API in `packages/plugin/src/acp/` talks to agents through
  the SDK's client connection and schema types, and the host's built-in ACP
  agents launch with the commands from the registry's entries.

License: Apache License 2.0, reproduced in the appendix below. Copyright 2025
Zed Industries, Inc. and contributors. Neither project ships a `NOTICE` file, so
no additional attribution text is carried.

## OpenAI Codex (`openai/codex`)

- Repository: https://github.com/openai/codex
- What: the Codex compaction request handling in
  `packages/ai/src/api/openai-codex-responses.ts` is ported from the
  `codex-rs` compaction endpoint.

License: Apache License 2.0, reproduced in the appendix below. The applicable
attribution from upstream's `NOTICE` at revision
`121f91fd5d9dc66017866ce9bdc49f1e182721df` is preserved here:

```text
OpenAI Codex
Copyright 2025 OpenAI
```

## OpenCode (`anomalyco/opencode`)

- Repository: https://github.com/anomalyco/opencode
- What: the TUI slash-command autocomplete (`packages/tui/src/lib/slash.ts`,
  `packages/tui/src/model/completion.ts`), the keymap wiring
  (`packages/tui/src/app/keymap.ts`), the queued-prompt rows
  (`packages/tui/src/ui/composer/queue.tsx`), Up/Down over a wrapped draft
  (`packages/tui/src/model/history.ts`), and patch-hunk splitting in
  `packages/tui/src/lib/output-diff.ts` are ported from OpenCode. The SDK admission
  vocabulary (`steer`/`queue`, `wait`, opaque cursors) follows OpenCode's v2
  design, as does re-delivery: `messages.redeliver`
  (`packages/core/src/kernel/queue.ts`) follows OpenCode v2's inbox
  `steer`/`queue`/`cancel` trio, and enter on an empty composer sending the
  front of the queue (`packages/tui/src/model/interactions.ts`) is its
  `onEmptySubmit`. The rename
  plugin's context construction, prompt, model fallback, and output cleanup
  (`packages/plugin/src/rename.ts`) port OpenCode v2. The web extension
  (`packages/agent/src/extensions/web/`) ports OpenCode v2's web search and
  fetch tools: its Exa, Firecrawl, Parallel, and Tavily adapters, their
  stateless MCP `tools/call` transport and response bounds, the result and
  error vocabulary, `web_fetch`'s Accept headers, Cloudflare-challenge retry
  and size limits, and the streaming HTML-to-Markdown and HTML-to-text
  converters (`packages/agent/src/extensions/web/html-markdown.ts`).
- The TUI selection handlers, clipboard adapter, pasted-text expansion, Mermaid
  renderer integration, queued-message editing, and local plugin reloads also
  adapt merged V2 PRs #45758, #41603, #39920, #41113, #44683, #39776, and #47388.
  Source functions retain upstream names; the source comments pin the merge commits.
- The TUI composer's collapsed pastes (`apps/tui/src/model/pastes.ts`) adapt
  OpenCode's prompt paste rule (`packages/cli-rs/crates/tui/src/prompt/paste.rs`):
  a long paste becomes a label, and pasting the same text again right after its
  label puts the text in its place.
- The 10 desktop scenarios in `packages/desktop/benchmark/` port OpenCode v2's
  startup, navigation, streaming, retained-memory, terminal, workspace-cycle,
  transport-reconnect, and Markdown-lifetime tests. Nyte runs them against the
  real Electron process tree and adds CPU, idle-wakeup, RSS, process-count, and
  macOS POWER measurements.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Beautiful Mermaid (`lukilabs/beautiful-mermaid`)

- Repository: https://github.com/lukilabs/beautiful-mermaid
- Package: `beautiful-mermaid` 1.1.3
- What: terminal Mermaid diagrams use its Unicode renderer. The docs also use
  its SVG renderer.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2026 Craft Docs

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## T3 Code (`pingdotgg/t3code`)

- Repository: https://github.com/pingdotgg/t3code
- The SQLite reader and checkpoint workers, large-parameter statement cache
  bypass, and connection tuning in `packages/host/src/store/sqlite*.ts` are adapted
  from `bf8ffe81a63c82d3de5fbaa9991fd5f30034a452`.
- The ACP v1/v2 handshake negotiation, generation detection, method/schema
  translation, async prompt completion, and `subagent_update`/`session_message`
  handling in `packages/agent/src/acp/` are adapted from
  `packages/effect-acp/src/client.ts` and
  `packages/provider-acp-registry/src/server/subagentSessions.ts` at commit
  `61c3e166525f6d44925d2d70c70dc5afe07cd90a`.
- The order in which `packages/agent/src/harness/handoff.ts` picks what a session
  is told of a chat, and telling a resumed session only what it missed, are
  adapted from `packages/provider-core/src/server/handoffBudget.ts` and
  `apps/server/src/orchestration-v2/ContextHandoffService.ts` at commit
  `458c6bdc1440806e6555ff7bd318b7f7818e54e8`.
- The global-path walk in `scripts/oxlint/ios/rules/hermes-apis.ts` is adapted
  from `oxlint-plugin-t3code/rules/no-hermes-unsupported-apis.ts` at commit
  `537f36aa61fff9c8a6cbe0d8d4877eea7453ddc0`.
- Telling an agent's installer from its path, asking that installer for the latest
  version, waiting for its uses before an update, checking the version after one, and
  the day a release has to be out before it is installed by itself, in
  `packages/agent/src/harness/installation.ts` and `updates.ts`, are
  adapted from `packages/provider-core/src/server/maintenanceResolver.ts`,
  `apps/server/src/provider/providerMaintenanceRunner.ts` and
  `apps/server/src/provider/ProviderAutoUpdate.ts` at commit `f7cea306`.
- The delayed, rate-limited reload of a crashed window in
  `apps/desktop/src/main/renderer-recovery.ts` is adapted from
  `DesktopWindow.ts`.
- Homepage: https://t3.codes

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Grok Build (`xai-org/grok-build`)

- Repository: https://github.com/xai-org/grok-build
- What: the TUI's startup appearance detection (`packages/tui/src/lib/theme.ts`)
  ports the `env_appearance` module of `xai-grok-pager-render`; the spinner and
  status glyphs (`packages/tui/src/lib/constants.ts`) port its `glyphs`. The slash
  dropdown's layout and selection behavior
  (`packages/tui/src/ui/composer/completion.tsx`,
  `packages/tui/src/model/dialogs/list.ts`, `packages/tui/src/ui/dialogs/list.tsx`)
  and the slash command model (`packages/tui/src/lib/slash.ts`) port
  `xai-grok-pager`.
- All of the above are adaptations rather than copies: they are rewritten in
  TypeScript against OpenTUI, and the semantic roles, detection order, and
  fallbacks differ from upstream where Nyte's structure differs.

License: Apache License 2.0, reproduced in the appendix below. Copyright
2023-2026 SpaceXAI. Upstream ships no `NOTICE` file, so no additional
attribution text is carried.

## Honk (`interfaces-lab/honk`)

- Repository: https://github.com/interfaces-lab/honk
- What: the desktop app's dense vertical sidebar, model-selection structure,
  work-detail controls, quiet grouped-work presentation, shared scrollport
  styling, StyleX layout schema, and right-side Changes workbench adapt Honk's
  interface structure to Nyte's SDK and TanStack Query projections.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.
Copyright (c) 2025 opencode

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Visual Studio Code (`microsoft/vscode`)

- Repository: https://github.com/microsoft/vscode
- What: the zsh and bash startup scripts in `packages/host/src/local/process/shell-integration`
  adapt portions of VS Code's shell integration scripts at tag `1.105.1`; the
  folder's `UPSTREAM.md` lists them. Cases of
  `TestAThreadThatGoesOnUnaskedOrIsGoneIsNoLongerAtAStop` in
  `server/modules/debug/parts_test.go` are adapted from `debugSession.test.ts`,
  and cases of `apps/desktop/src/renderer/language/snippet.test.ts` from
  `snippetParser.test.ts`, at commit `318fc67206`.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2015 - present Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## EasyList and EasyPrivacy

- Homepage: https://easylist.to
- What: `packages/desktop/scripts/build-adblock.mjs` fetches both lists at build
  time and serializes them into `resources/adblock.bin`, which the desktop app
  bundles as an extra resource for the browser panel. No list text is copied
  into Nyte source files. The engine that reads them is `@ghostery/adblocker`
  (MPL-2.0), used as an ordinary dependency.

License: dual-licensed under the GNU General Public License version 3 and the
Creative Commons Attribution-ShareAlike 3.0 Unported license, at the user's
choice. Nyte redistributes the lists under CC BY-SA 3.0.

## Inter (`rsms/inter`) and JetBrains Mono (`JetBrains/JetBrainsMono`)

- Repositories: https://github.com/rsms/inter,
  https://github.com/JetBrains/JetBrainsMono
- What: the desktop app bundles both as variable WOFF2 files through
  `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono`,
  loaded from `packages/desktop/src/renderer/src/main.tsx`. Inter is the
  default interface face; JetBrains Mono is a selectable code face. The
  published `@nyte-ai/ui` package also ships Inter's variable files in
  `packages/ui/fonts`, beside its license. The font files are redistributed
  unmodified.

License: SIL Open Font License, Version 1.1. Copyright 2016 The Inter Project
Authors; Copyright 2020 The JetBrains Mono Project Authors. The full license
text ships alongside each package as `LICENSE`.

## Geist and Geist Pixel (`vercel/geist-font`)

- Repository: https://github.com/vercel/geist-font
- What: the website loads Geist and Geist Mono through `@fontsource-variable/geist`
  and `@fontsource-variable/geist-mono`, and ships Geist Pixel Square in
  `apps/web/src/fonts`. The Elyx brand project copies Geist Regular, Medium and
  SemiBold and Geist Pixel Square into `design/brand/fonts`; the Pixel file is
  converted from WOFF2 to TTF, with its outlines unchanged.

License: SIL Open Font License, Version 1.1. Copyright 2024 The Geist Project
Authors.

## Fumadocs (`fuma-nama/fumadocs`)

- Repository: https://github.com/fuma-nama/fumadocs
- What: the docs site's Mermaid MDX component
  (`apps/web/src/components/mdx/mermaid.tsx`) is ported from the Fumadocs
  docs app, adapted to render through `beautiful-mermaid` and to follow the
  active light or dark theme without a client-side re-render.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2023 Fuma

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## snapcn (`snapcndev/snapcn`)

- Repository: https://github.com/snapcndev/snapcn
- What: the launch film's Logo Flicker and Check Cycle scenes
  (`packages/lab/video/src/snap-cn/`) are adapted from snapcn's registry
  components at commit `47ee435f17d85f74abf48b095b40d64fc9616fb0`.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2026 Sri Nath (snap-cn)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Ghostty (`ghostty-org/ghostty`)

- Repository: https://github.com/ghostty-org/ghostty
- What: `apps/desktop/src/renderer/terminal/vt/ghostty-vt.wasm` is the signed libghostty-vt
  WebAssembly build from Ghostty's `tip` release at the commit recorded in
  `server/scripts/ghostty-vt.json`, shipped unmodified. The `nyte server` binary statically
  links libghostty-vt built from that commit's signed source tarball.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) 2024 Mitchell Hashimoto, Ghostty contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Naybr, "Copyright Free Gameplay (No Commentary) - Minecraft Survival"

- Source: https://www.youtube.com/watch?v=GPsGyv5zTlM, by Naybr (youtube.com/@Naybr)
- What: the launch film opens on four shots from 0:30 to 2:30 of this video
  (`clip` in `packages/lab/video/src/film/media.ts`). The footage is not in
  the repository; `packages/lab/video/README.md` says how to fetch it.

License: Creative Commons Attribution, as published on YouTube. The author
allows use, modification, redistribution and monetisation, with this credit
wherever the gameplay is used: "Gameplay – youtube.com/@Naybr".

## Photographs in the launch film

- Source: Wikimedia Commons; each file's author and source page are listed in
  `photos` in `packages/lab/video/src/film/media.ts`.
- What: eleven photographs the launch film cuts between. They are not in the
  repository.

License: every one is public domain or CC0. None requires attribution.

## iPhone in Nyte Studio’s Director’s Cut

[iPhone 17 Pro Max](https://sketchfab.com/3d-models/iphone-17-pro-max-87fc1df741384124a8ce0226d2b2058d)
by [MajdyModels](https://sketchfab.com/MG990) is licensed under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
The original USDZ comes from [Slice’s model collection](https://github.com/rit3zh/Slice/tree/5b43a3bb2576bc0c05bc4332c6b3942a90a59099/Sources/SliceCore/Resources/Models).
Nyte Studio reorients and fits the mesh to the simulator footage, replaces
the original textures and materials, and lights and animates the handset.

## Yoga (`facebook/yoga`)

- Repository: https://github.com/facebook/yoga
- What: the flexbox layout engine. Nyte Studio builds version 3.2.2 from source
  as a Swift package and links it into `NyteStudio` and `lune`, where it lays
  out the frames of a Lune design. Nyte Studio also bundles Inter, under the
  entry above, and ships both licenses in its app bundle.

License: MIT, with the following notice:

```text
MIT License

Copyright (c) Facebook, Inc. and its affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Program Status and Program Resume Protocols (Superlogical)

- Specifications: https://www.superlogical.com/rex/docs/build/program-status
  and https://www.superlogical.com/rex/docs/build/program-resume
- What: `server/modules/terminals` and `apps/tui/src/lib` implement both protocols.
  The tests use the specifications' example reports as test vectors, and
  `server/modules/terminals/programs_test.go` adapts their `resume-wrap` script.

License: the specifications state none.

## Rex page (Superlogical)

- Source: https://www.superlogical.com/rex, its server-rendered markup, stylesheets and page script.
- What: the landing page's twin, kept in the lab (`packages/lab/src/twin/`, which Git ignores),
  ports the films' grain noise from that page's lens shader in `lens.ts`, and `timeline.tsx` takes
  its camera's parameters (distance, elevation, azimuth, roll, field of view, focus, blur) and the
  lens's vignette and depth of field from the page's film boards.
- Dock icons: Finder, Safari, System Settings and Trash in the landing page's hero
  (`apps/web/public/landing/hero/dock-*.webp`) are macOS's own, converted from the system's icon
  files.

License: the page states none.

## OKLab (Björn Ottosson)

- Source: https://bottosson.github.io/posts/oklab/
- What: the linear sRGB to OKLab matrices and their inverse in
  `apps/desktop/src/renderer/theme/color.ts`, which the theme generator
  converts colours with.

License: public domain, as the post dedicates its conversion code (also
offered under MIT where public domain isn't recognised).

## Appendix: Apache License 2.0

This is the license for Pierre, Grok Build, and OpenAI Codex above. Section 4
governs redistribution: it requires that recipients receive this license text,
that modified files say they were changed, and that copyright and attribution
notices are retained. The `Based on <link>` headers on each ported file carry
the change notice, and the copyright holders are named in their entries above.
None of these upstreams ships a `NOTICE` file, so section 4(d) adds nothing
here.

```text

                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

## BeautifulMermaid (`lukilabs/beautiful-mermaid-swift`)

- Repository: https://github.com/lukilabs/beautiful-mermaid-swift
- What: draws Mermaid diagrams with Core Graphics. Nyte Studio builds version
  1.0.4 from source as a Swift package and links it into `NyteStudio`, where it
  draws the diagrams in a chat reply. Its license ships in the app bundle.

License: MIT, Copyright (c) 2026 Craft Docs.

## ElkSwift (`lukilabs/elk-swift`)

- Repository: https://github.com/lukilabs/elk-swift
- What: a Swift port of the Eclipse Layout Kernel's layered layout, which
  BeautifulMermaid depends on. Nyte Studio builds version 1.0.2 from source,
  unmodified, and links it into `NyteStudio`. The source is available at the
  repository above, and the full license ships in the app bundle.

License: Eclipse Public License 2.0, https://www.eclipse.org/legal/epl-2.0/.

## Expo morphing menu (iOS)

The attachment surface under `apps/ios/src/composer/` (`composer-capsule.tsx`,
`attachment-surface.tsx`, `attachment-morph.ts`, `attachment-photo-grid.tsx`,
`attachment-flight.ts`, `staged-thumb.tsx`) ports the corresponding components and
timing constants from
[rit3zh/expo-morphing-menu](https://github.com/rit3zh/expo-morphing-menu),
commit `0aca4280254850ad065987bb8641ba69ae8ac891`: the second glass surface over the
keyboard that opens out of the + and grows into the camera or the photo grid, its
open and extend progress values and their content fades, the glass materializing
once the shape is part grown, the + fading as the surface takes over, the photo
cells and their selection badge, thumbnail entry and removal, and the measured photo
flight. Nyte places the menu and panel and tunes the springs to a reference recording
of the same interaction, scales each side's content to the shape as it changes, keeps
the grid open for more photos and counts them on its Done button, and keeps its
photo-permission, image-staging, annotation, and camera-capture integrations.
The upstream project is an Expo example app, not an npm library.

The MIT License (MIT)

Copyright (c) 2015-present 650 Industries, Inc. (aka Expo)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Expo composer hold menu (iOS)

The press-and-hold recent-photo tray under `apps/ios/src/composer/` (`add-button.tsx`,
`hold-tray.tsx`, `hold-tray-tile.tsx`, `hold-tray-geometry.ts`) ports the hold gesture, its
stay-open release, tile metrics and springs from
[rit3zh/expo-composer-hold-menu](https://github.com/rit3zh/expo-composer-hold-menu),
commit `d3c3dd96dffb8cf79a2d406688630e04747f2a9a`. It uses Nyte's recent-photo reader and
photo staging, and toggles each tile instead of closing on a pick. The upstream project is an Expo example app under the MIT License, with the
same copyright and permission notice as above.

## Tailscale (iOS)

The built-in Tailscale device in `apps/ios/modules/nyte-tailscale/` links these Go
modules into the app. Their licenses must ship with every build.

| Module | License |
| --- | --- |
| [tailscale.com](https://github.com/tailscale/tailscale) v1.106.4 | BSD-3-Clause |
| [gvisor.dev/gvisor](https://github.com/google/gvisor) (Tailscale's netstack) | Apache-2.0 |
| [github.com/tailscale/wireguard-go](https://github.com/tailscale/wireguard-go) | MIT |
| The Go standard library and `golang.org/x/*` | BSD-3-Clause |

The full list of Go modules and versions is `apps/ios/modules/nyte-tailscale/go/go.sum`;
`GOWORK=off go list -m all` in that `go/` folder prints the modules the build uses.

## iOS terminal (`apps/ios/modules/nyte-terminal`)

| Component | License | Use |
| --- | --- | --- |
| [libghostty-vt](https://github.com/ghostty-org/ghostty) vt-1.0.2, the pin in `server/scripts/ghostty-vt.json` | MIT | `apps/ios/modules/nyte-terminal/ios/Vendor/GhosttyVt.xcframework` contains the iPhone and Simulator libraries and headers from [Ghostty's release](https://release.files.ghostty.org/libghostty-vt/1.0.2/ghostty-vt-1.0.2.xcframework.zip). The app links them statically. |
| [T3 Code](https://github.com/pingdotgg/t3code) `apps/mobile/modules/t3-terminal` | MIT, Copyright (c) 2026 T3 Tools Inc. | Reference for the CoreText render-state walk in `TerminalCanvas.swift`, the wheel routing in `TerminalView.swift`, the text sheet in `TerminalCopySheet.swift` and the [iOS vendoring approach](https://github.com/pingdotgg/t3code/blob/e033d6dc89ba7cff4b1628640286291bde26b7fd/apps/mobile/modules/t3-terminal/scripts/vendor-libghostty-vt-ios.sh) in `scripts/vendor-vt.sh`. Its sizing, where the smallest client wins, is not used. |
