// Writes the foundation boards from the token files, and the guideline boards from the NDS and app design skills.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const here = import.meta.dirname;
const root = resolve(here, "../../..");
const read = (path) => readFile(resolve(root, path), "utf8");
const quote = (text) =>
  JSON.stringify(text.replaceAll(/`|\*\*/gu, "").replaceAll(/\[([^\]]+)\]\([^)]+\)/gu, "$1").trim());
const camel = (name) =>
  name
    .replaceAll(/[^\w]+(\w)/gu, (_, letter) => letter.toUpperCase())
    .replaceAll(/\W/gu, "")
    .replace(/^\w/u, (letter) => letter.toLowerCase());
const inserts = (names) =>
  `overrides: [\n${names.map((name, index) => `insert(${name}, after = ${index === 0 ? ".nil" : names[index - 1]})`).join(",\n")}\n]`;

/** The groups in a token file, each with its members. */
async function tokens(file) {
  const source = await readFile(resolve(here, "../tokens", file), "utf8");
  return new Map(
    [...source.matchAll(/^export ([\w-]+) = tokens[^{]*\{\n([\s\S]*?)\n\}/gmu)].map(([, name, body]) => [
      name,
      [...body.matchAll(/^ {2}([\w-]+): (.+?),?$/gmu)].map(([, key, value]) => [key, value]),
    ]),
  );
}

async function board(folder, file, { title, summary, code, imports = [], sections }) {
  await writeFile(
    resolve(here, "..", folder, `${file}.elyx`),
    `import "components/board.elyx" as sheet
${imports.join("\n")}

// Written by kit/foundations.mjs from ${code}. Change that, then run kit/build.sh.
export ${camel(file)}Board = frame : sheet.boardPage {
  meta: {code: ${quote(code)}},
  ${inserts(["header", ...sections.map((one) => one.name)])},

  header = frame : sheet.boardHeader {
    title {contents: ${quote(title)}}
    summary {contents: ${quote(summary)}}
  }

${sections.map((one) => one.text).join("\n\n")}
}
`,
  );
}

const samples = (name, heading, items) => ({
  name,
  text: `${name} = frame : sheet.boardSection {
    heading {contents: ${quote(heading)}}
    stage {
      overrides: [insert(row, after = .nil)],
      row = frame : sheet.samples {
        ${inserts(items.map((one) => one.name))},
        ${items.map((one) => one.text).join("\n")}
      }
    }
  }`,
});
const label = (name, value) => `name {contents: ${quote(name)}}\nvalue {contents: ${quote(value)}}`;
const swatch = (key, fill) => ({
  name: `${camel(key)}Swatch`,
  text: `${camel(key)}Swatch = frame : sheet.swatch {
    chip {fill[0].color: ${fill[1]}}
    label {${label(key, fill[0])}}
  }`,
});

for (const folder of ["foundations", "guidelines"]) {
  await rm(resolve(here, "..", folder), { recursive: true, force: true });
  await mkdir(resolve(here, "..", folder), { recursive: true });
}

const color = await tokens("color.elyx");
const colorDark = await tokens("color-dark.elyx");
/** A colour's light and dark values. */
const both = (group, key, value) => `${value} · ${colorDark.get(`${group}-dark`).find(([name]) => name === key)[1]}`;
const usage = new Map(
  [...(await read("packages/ui/skills/nds/foundations/colour.md")).matchAll(/^\| `(content\w+)` \| ([^|]+) \|$/gmu)].map(
    ([, name, use]) => [name.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`), use.trim()],
  ),
);
const families = Object.groupBy(color.get("role"), ([key]) =>
  key.startsWith("bg-control")
    ? "Control"
    : key.startsWith("button-") || key === "bg-interactive-strong"
      ? "Action"
      : key.endsWith("-material") || key === "window-wash"
        ? "Material"
        : ({ content: "Content", stroke: "Stroke", fill: "Fill", bg: "Surface" }[key.split("-")[0]] ?? "Other"),
);

await board("foundations", "color", {
  title: "Color roles",
  summary: "Read colour from a role, never a literal. Values are light, then dark.",
  code: "packages/ui/src/styles/roles.stylex.ts",
  imports: ['import "tokens/color.elyx" as color'],
  sections: [
    ...Object.entries(families).map(([family, rows]) =>
      samples(`${camel(family)}Roles`, family, rows.map(([key, value]) => swatch(key, [usage.get(key) ?? both("role", key, value), `color.role.${key}`]))),
    ),
    ...["primary", "success", "warning", "danger"].map((one) =>
      samples(`${one}Intent`, `intent.${one}`, color.get(`intent-${one}`).map(([key, value]) => swatch(key, [both(`intent-${one}`, key, value), `color.intent-${one}.${key}`]))),
    ),
  ],
});

await board("foundations", "hue", {
  title: "Hues",
  summary: "Each hue scopes the roles inside it, such as surfaceTheme.blue. Use them for categories and data, not decoration.",
  code: "packages/ui/src/styles/theme.stylex.ts",
  imports: ['import "tokens/hue.elyx" as hue'],
  sections: [...(await tokens("hue.elyx"))].map(([name, rows]) =>
    samples(`${camel(name)}Ramp`, name.replace("hue-", "surfaceTheme."), rows.map(([key, value]) => swatch(key, [value, `hue.${name}.${key}`]))),
  ),
});

const size = await tokens("size.elyx");
const sample = (key, value, body) => ({
  name: `${camel(`${key}`)}Sample`,
  text: `${camel(`${key}`)}Sample = frame {
    layout: {stack: {direction: .column, item-gap: 8px}},
    children: [specimen, label],
    specimen = frame {${body}}
    label = frame : sheet.tokenLabel {${label(key, value)}}
  }`,
});

await board("foundations", "space", {
  title: "Space, radius and size",
  summary: "Distance shows grouping: within a unit s0_5 to s1_5, between siblings s2, between groups s4 to s6, between sections s6 to s8.",
  code: "packages/ui/src/styles/schema.stylex.ts",
  imports: ['import "tokens/color.elyx" as color', 'import "tokens/size.elyx" as geo'],
  sections: [
    samples("spaceScale", "space", size.get("space").map(([key, value]) => sample(key, value, `width: geo.space.${key}, height: 32px, fill: color.role.content-accent`))),
    samples("radiusScale", "radius", size.get("radius").map(([key, value]) => sample(key, value, `width: 72px, height: 56px, fill: color.role.fill-secondary, border: color.role.stroke-secondary, corner-radius: geo.radius.${key}`))),
    samples(
      "controlScale",
      "Control, glyph, avatar and row heights",
      size.get("size").filter(([key]) => /^(control-height|glyph|avatar|row-height|command)/u.test(key)).map(([key, value]) => sample(key, value, `width: 40px, height: geo.size.${key}, fill: color.role.fill-primary, corner-radius: geo.radius.indicator`)),
    ),
  ],
});

const fonts = await tokens("type.elyx");
const line = (key, words, extra = "") => ({
  name: `${camel(key)}Line`,
  text: `${camel(key)}Line = frame {
    width: 600px,
    layout: {stack: {direction: .column, item-gap: 4px}},
    children: [sample, label],
    sample = text : sheet.body {contents: ${quote(words)}, fill: color.role.content-primary${extra}}
    label = frame : sheet.tokenLabel {${label(key.replace("text-", "text."), words === key ? "" : (fonts.get("font-size").find(([name]) => name === key) ?? ["", ""])[1] + (fonts.get("leading").some(([name]) => name === key) ? " pt" : ""))}}
  }`,
});

await board("foundations", "type", {
  title: "Type",
  summary: "Inter for the interface, the system monospace for code. Pair a size with regular for reading and medium for labels and titles.",
  code: "packages/ui/src/styles/text.stylex.ts",
  imports: ['import "tokens/color.elyx" as color', 'import "tokens/type.elyx" as typo'],
  sections: [
    samples(
      "scale",
      "Scale",
      fonts.get("font-size").map(([key]) =>
        line(key, "Move the sidebar to any edge", `, font-size: typo.font-size.${key}, line-height: typo.leading.${key}${key === "text-code" ? ", font-family: typo.family.mono" : ""}`),
      ),
    ),
    samples(
      "weights",
      "Weights",
      [
        ["Regular", "400, body text"],
        ["Medium", "500, labels, row titles and size-led titles"],
        ["SemiBold", "600, body-size section headings and lead metrics"],
      ].map(([style, use]) => ({
        name: `${camel(style)}Weight`,
        text: `${camel(style)}Weight = frame {
          width: 600px,
          layout: {stack: {direction: .column, item-gap: 4px}},
          children: [sample, label],
          sample = text : sheet.body {contents: "Move the sidebar to any edge", fill: color.role.content-primary, font-size: typo.font-size.text-lg, line-height: typo.leading.text-lg, font-style: "${style}"}
          label = frame : sheet.tokenLabel {${label(style, use)}}
        }`,
      })),
    ),
  ],
});

await board("foundations", "icons", {
  title: "Icons",
  summary: "Central Icons at radius 2, drawn from the package. Name one with Icon's name. File icons come from the file's path.",
  code: "packages/ui/src/icon.tsx",
  imports: ['import "components/controls.tsx" as controls'],
  sections: ["IconSheet", "FileIconSheet"].map((one) => ({
    name: `${camel(one)}Section`,
    text: `${camel(one)}Section = frame : sheet.boardSection {
      heading {contents: "${one === "IconSheet" ? "Icon" : "FileTypeIcon"}"}
      stage {overrides: [insert(example, after = .nil)], example = frame : controls.${one} {width: 100%}}
    }`,
  })),
});

/** Splits a skill into its sections, each a heading with lines to read. */
function sectionsOf(markdown) {
  return [...markdown.replace(/^---[\s\S]*?\n---\n/u, "").matchAll(/^## (.+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gmu)].map(([, heading, body]) => ({
    heading,
    lines: body
      .split("\n")
      .filter((one) => one.trim() !== "" && !/^\|[\s|:-]+\|$/u.test(one) && !one.startsWith("```"))
      .map((one) =>
        one.startsWith("|")
          ? `•  ${one.split("|").slice(1, -1).map((cell) => cell.trim()).filter(Boolean).join("  ·  ")}`
          : one.replace(/^\s*- /u, "•  "),
      ),
  }));
}

const nds = "packages/ui/skills/nds/SKILL.md";
const app = ".agents/skills/nyte-design/SKILL.md";
const guides = [
  ["layout", "Layout and hierarchy", "What leads a view, and how little it takes to show it.", nds, ["Priority order", "Layout decisions", "Visual hierarchy", "Spacing"]],
  ["surfaces", "Surfaces, colour and data", "One continuous canvas. Fills, borders and colour only where they mean something.", nds, ["Surfaces, color, and icons", "Data and charts"]],
  ["copy-and-motion", "Copy and motion", "Say what the control does. Move only to show a change.", nds, ["Copy", "Motion"]],
  ["review", "Review", "What to remove, and what to check before handing a screen over.", nds, ["Anti-patterns", "Pre-handoff checklist"]],
  ["app-surfaces", "Nyte's surfaces", "One visual language. Surfaces differ in density and chrome, not vocabulary.", app, ["Surface taxonomy", "Rhythm and typography", "Settings and usage components", "Copy conventions", "Review checklist"]],
];

for (const [file, title, summary, source, wanted] of guides) {
  const all = sectionsOf(await read(source));
  await board("guidelines", file, {
    title,
    summary,
    code: source,
    sections: wanted.map((heading) => {
      const found = all.find((one) => one.heading === heading);
      if (found === undefined) throw new Error(`${source} has no "${heading}" section.`);
      const name = `${camel(heading)}Rules`;
      return {
        name,
        text: `${name} = frame : sheet.boardRules {
          heading {contents: ${quote(heading)}}
          lines {contents: ${quote(found.lines.join("\n"))}}
        }`,
      };
    }),
  });
}
console.log("foundations and guidelines written");
