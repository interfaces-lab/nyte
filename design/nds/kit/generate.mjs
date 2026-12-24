// Lists the NDS examples the docs site shows, so every one can be placed on a board. Writes gen/<component>.ts for
// the build and examples/<component>.tsx for the boards. Overlays also get an open copy, since Elyx never clicks.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const here = import.meta.dirname;
const source = resolve(here, "../../../apps/web/src/components/components/examples");
const gen = join(here, "gen");
const placed = resolve(here, "../examples");

const closed = "useState(false)";

/** What to change in each overlay's examples so they start open. */
const OPENS = {
  autocomplete: [/<Autocomplete(?=\s)/gu, "<Autocomplete defaultOpen"],
  command: [closed, "useState(true)"],
  // A context menu opens at the pointer. The same parts open under a menu's trigger.
  "context-menu": [
    /<ContextMenu(?=>)|ContextMenu|context-menu/gu,
    (match) => ({ "<ContextMenu": "<Menu defaultOpen", "context-menu": "menu" })[match] ?? "Menu",
  ],
  dialog: [/<Dialog\.Root(?=>)|useState\(false\)/gu, (match) => (match === closed ? "useState(true)" : "<Dialog.Root defaultOpen")],
  menu: [/<Menu(?=[\s>])/gu, "<Menu defaultOpen"],
  morph: [closed, "useState(true)"],
  popover: [/<Popover\.Root(?=[\s>])/gu, "<Popover.Root defaultOpen"],
  "preview-card": [/<PreviewCard(?=>)/gu, "<PreviewCard defaultOpen"],
  select: [/<Select(?=[\s>])/gu, "<Select defaultOpen"],
  toast: [/^/u, ""],
  tooltip: [/<Tooltip(?=>)/gu, "<Tooltip defaultOpen"],
};

/** Components whose examples are several small pieces, set in a row. The rest get a column to fill. */
const ROWS = new Set(
  "avatar badge button file-type-icon icon kbd loader popover spinner switch toast toggle tooltip".split(" "),
);

/** Examples of wiring, which look like another example. */
const SKIPS = new Set(["link/router.tsx"]);

/** Runs the button's handler once the example is up, in place of a click. */
function clickOnMount(code) {
  const start = code.indexOf("onClick={") + "onClick={".length;
  let end = start;
  for (let depth = 1; depth > 0; end += 1) depth += { "{": 1, "}": -1 }[code[end]] ?? 0;
  const handler = code.slice(start, end - 1);

  return `import { useEffect } from "react";\n${code.replace(
    "export function Component() {",
    `const click = ${handler};\n\nexport function Component() {\n  useEffect(() => void click(), []);`,
  )}`;
}

const pascal = (name) =>
  name.replaceAll(/(?:^|-)(\w)/gu, (_, letter) => letter.toUpperCase());

await rm(gen, { recursive: true, force: true });
await rm(placed, { recursive: true, force: true });
await mkdir(join(gen, "open"), { recursive: true });
await mkdir(placed, { recursive: true });

let count = 0;

for (const component of (await readdir(source)).sort()) {
  const files = (await readdir(join(source, component))).filter((file) => file.endsWith(".tsx"));
  if (files.length === 0) continue;
  const layout = ROWS.has(component) ? "row" : "column";
  const names = [];
  const lines = [`import "../base.ts";`, `import { example } from "../example.tsx";`];

  for (const file of files.sort()) {
    if (SKIPS.has(`${component}/${file}`)) continue;
    const name = `${pascal(component)}${pascal(file.replace(".tsx", ""))}`;
    lines.push(
      `import { Component as ${name}Example } from "../../../../apps/web/src/components/components/examples/${component}/${file}";`,
      `export const ${name} = example(${name}Example, "${layout}");`,
    );
    names.push(name);

    const change = OPENS[component];
    if (change === undefined) continue;
    const code = await readFile(join(source, component, file), "utf8");
    const open = (component === "toast" ? clickOnMount(code) : code)
      .replace(...change)
      .replaceAll(/from "\.\.\//gu, `from "../../../../../apps/web/src/components/components/examples/`);
    await writeFile(join(gen, "open", `${component}-${file}`), open);
    lines.push(
      `import { Component as ${name}OpenExample } from "./open/${component}-${file}";`,
      `export const ${name}Open = example(${name}OpenExample, "${layout}");`,
    );
    names.push(`${name}Open`);
  }

  await writeFile(
    join(placed, `${component}.tsx`),
    `// Written by kit/generate.mjs from the docs site's examples.\nimport * as built from "../kit/out/${component}.js";\n\n${names.map((name) => `export function ${name}() {\n  return <built.${name} />;\n}`).join("\n\n")}\n`,
  );
  await writeFile(join(gen, `${component}.ts`), `${lines.join("\n")}\n`);
  count += names.length;
}

console.log(`${String(count)} examples`);
