// Writes one board per NDS component: what it is for, its examples as they ship, and its rules. The words come
// from packages/ui/src/<component>.doc.ts, and the headings from the docs site.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const here = import.meta.dirname;
const root = resolve(here, "../../..");
const pages = resolve(root, "apps/web/content/design/components");
const boards = resolve(here, "../boards");
const pascal = (name) => name.replaceAll(/(?:^|-)(\w)/gu, (_, letter) => letter.toUpperCase());
const camel = (name) => pascal(name).replace(/^\w/u, (letter) => letter.toLowerCase());
const quote = (text) => JSON.stringify(text.replaceAll("`", ""));

const docs = new Map();
for (const file of await readdir(resolve(root, "packages/ui/src"))) {
  if (!file.endsWith(".doc.ts")) continue;
  const { doc, default: main } = await import(resolve(root, "packages/ui/src", file));
  docs.set(file.replace(".doc.ts", ""), doc ?? main);
}

await rm(boards, { recursive: true, force: true });
await mkdir(boards, { recursive: true });
const { pages: order } = JSON.parse(await readFile(resolve(pages, "meta.json"), "utf8"));

for (const page of order) {
  const mdx = await readFile(resolve(pages, `${page}.mdx`), "utf8");
  const doc = docs.get(page === "dialog" ? "dialog" : page);
  if (doc === undefined) throw new Error(`${page} has no doc.ts.`);
  const placed = [];

  for (const [, heading, body] of mdx.matchAll(/^## (.+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gmu)) {
    for (const [, component, example] of body.matchAll(/<Example name="([\w-]+)\/([\w-]+)"/gu)) {
      const name = `${pascal(component)}${pascal(example)}`;
      const built = await readFile(resolve(here, "../examples", `${component}.tsx`), "utf8").catch(() => "");
      const shown = built.includes(`function ${name}Open(`) ? `${name}Open` : name;
      if (built.includes(`function ${shown}(`)) placed.push({ heading, component, shown });
    }
  }

  const imports = [...new Set(placed.map((one) => one.component))];
  const sections = placed.map(({ heading, component, shown }) => ({
    name: `${camel(shown)}Section`,
    text: `    ${camel(shown)}Section = frame : sheet.boardSection {
      heading {contents: ${quote(heading)}}

      stage {
        overrides: [insert(example, after = .nil)],

        example = frame : ${camel(component)}Code.${shown} {${component === "command" ? "width: 640px, height: 440px" : ""}}
      }
    }`,
  }));
  const rules = [
    ["dos", "Do", doc.guidance?.do ?? []],
    ["donts", "Don't", doc.guidance?.dont ?? []],
    ["access", "Accessibility", doc.accessibility ?? []],
  ].filter(([, , lines]) => lines.length > 0);
  const name = camel(page);
  const children = ["header", ...sections.map((one) => one.name), ...rules.map(([key]) => key)];

  await writeFile(
    resolve(boards, `${page}.elyx`),
    `import "components/board.elyx" as sheet
${imports.map((component) => `import "examples/${component}.tsx" as ${camel(component)}Code`).join("\n")}

// Written by kit/boards.mjs. Change packages/ui/src/${page}.doc.ts or the docs example, then run kit/build.sh.
export ${name}Board = frame : sheet.boardPage {
  meta: {code: "packages/ui/src/${page}.tsx"},
  overrides: [
${children.map((child, index) => `    insert(${child}, after = ${index === 0 ? ".nil" : children[index - 1]})`).join(",\n")}
  ],

  header = frame : sheet.boardHeader {
    title {contents: ${quote(doc.title)}}
    summary {contents: ${quote(doc.summary)}}
  }

${sections.map((one) => one.text.replaceAll(/^ {2}/gmu, "")).join("\n\n")}

${rules
  .map(
    ([key, title, lines]) => `  ${key} = frame : sheet.boardRules {
    heading {contents: ${quote(title)}}
    lines {contents: ${quote(lines.map((line) => `•  ${line}`).join("\n"))}}
  }`,
  )
  .join("\n\n")}
}
`,
  );
}
console.log(`${String(order.length)} boards`);
