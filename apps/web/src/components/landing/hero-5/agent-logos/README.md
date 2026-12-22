# Agent logo sources

Source SVGs used to generate the ASCII logos in [`ascii-logos.ts`](../ascii-logos.ts).

## Generation pipeline

1. Crop each SVG to its visible ink bounds.
2. Fit into a 264x280 pixel frame.
3. Strip opaque backgrounds.
4. Sample onto a 44x28 character grid using ` .:-=+*#%@`.

## Sources

| Asset | File | Source |
| --- | --- | --- |
| Claude | `claude.svg` | https://raw.githubusercontent.com/pheralb/svgl/main/static/library/claude-ai-icon.svg |
| OpenAI | `codex.svg` | https://raw.githubusercontent.com/pheralb/svgl/main/static/library/openai.svg |
| Pi | `pi.svg` | https://pi.dev/favicon.svg |
| Amp | `amp.svg` | https://ampcode.com/logo-light.svg |
| Factory | `factory.svg` | https://factory.com/favicon.svg |
| Capy | `capy.svg` | https://capy.ai/_marketing/favicon/favicon.svg |
| Cursor | `cursor.svg` | https://raw.githubusercontent.com/pheralb/svgl/main/static/library/cursor_light.svg |
| OpenCode | `opencode.svg` | https://raw.githubusercontent.com/pheralb/svgl/main/static/library/opencode.svg |

All marks remain the property of their respective owners.
