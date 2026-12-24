// NDS parses Markdown in WebAssembly, which Elyx doesn't have. Its examples never change, so they are rendered
// here and kept as markup.
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const file = resolve(import.meta.dirname, "out/markdown.js");
const examples = Object.entries(await import(file)).map(([name, Component]) => [
  name,
  renderToStaticMarkup(createElement(Component)),
]);

for (const [name, html] of examples) if (html.length < 40) throw new Error(`${name} rendered nothing.`);

await writeFile(
  file,
  `import { jsx } from "react/jsx-runtime";\n${examples
    .map(
      ([name, html]) =>
        `export function ${name}() {\n  return /* @__PURE__ */ jsx("div", { dangerouslySetInnerHTML: { __html: ${JSON.stringify(html)} } });\n}`,
    )
    .join("\n")}\n`,
);
console.log(`${String(examples.length)} Markdown examples prerendered`);
