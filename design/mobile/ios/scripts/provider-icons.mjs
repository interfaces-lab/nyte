// Central Icons are licensed and kept out of git, so this reads them as packages/ui resolves them.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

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
      "Central Icons aren't installed. Set CENTRAL_LICENSE_KEY and run pnpm install.",
    );
  }
}

const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const folder = new URL("../icons/central/", import.meta.url);

mkdirSync(folder, { recursive: true });

for (const [name, component] of Object.entries(PROVIDER_ICONS)) {
  const markup = renderToStaticMarkup(createElement(central(component), { mode: "raw" }));

  writeFileSync(new URL(`${name}.svg`, folder), `${markup.replaceAll("currentColor", "#000")}\n`);
  console.log(`${name}.svg`);
}
