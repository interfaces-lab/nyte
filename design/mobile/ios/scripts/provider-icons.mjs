// Writes the provider marks the boards use to icons/central/*.svg.
// They are Central Icons, licensed and kept out of git, so this reads them
// from packages/ui, which installs them. Run from design/mobile/ios:
//   node scripts/provider-icons.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

// The names and components `packages/ui/src/glyphs/central.tsx` gives each
// provider. Desktop picks one with `providerIcon` in
// apps/desktop/src/renderer/models/picker-state.ts.
const PROVIDER_ICONS = {
  "provider-claude-code": "IconClawd",
  "provider-openai-codex": "IconOpenaiCodex",
};

const ui = new URL("../../../../packages/ui/package.json", import.meta.url);
const require = createRequire(ui);

function central(component) {
  try {
    return require(`central-icons/${component}`)[component];
  } catch {
    throw new Error(
      "Central Icons aren't installed in packages/ui. Set CENTRAL_LICENSE_KEY and run pnpm install.",
    );
  }
}

const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const folder = new URL("../icons/central/", import.meta.url);

mkdirSync(folder, { recursive: true });

for (const [name, component] of Object.entries(PROVIDER_ICONS)) {
  const markup = renderToStaticMarkup(createElement(central(component), { mode: "raw" }));

  // Elyx tints near-black ink, so the mark is written in black.
  writeFileSync(new URL(`${name}.svg`, folder), `${markup.replaceAll("currentColor", "#000")}\n`);
  console.log(`${name}.svg`);
}
