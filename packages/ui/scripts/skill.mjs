import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { docMarkdown } from "../src/doc.ts";
import { platformColors, platformScopes } from "../src/platform-colors.ts";
import {
  gap,
  hairline,
  inset,
  motion,
  radius,
  space,
  target,
  text,
  weight,
} from "../src/platform-scale.ts";

const check = process.argv.includes("--check");

const root = join(import.meta.dirname, "..");

const sources = join(import.meta.dirname, "skill");

const output = join(root, "skills", "nds");

const design = join(root, "..", "..", "apps", "web", "content", "design");

const exportsMap = JSON.parse(await readFile(join(root, "package.json"), "utf8")).exports;

const docs = [];

for (const file of (await readdir(join(root, "src"))).filter((name) => name.endsWith(".doc.ts"))) {
  const { doc } = await import(`../src/${file}`);

  if (doc.status === "public") docs.push({ entry: file.slice(0, -".doc.ts".length), doc });
}

docs.sort((a, b) => a.doc.title.localeCompare(b.doc.title));

const parts = new Map(docs.flatMap(({ doc }) => Object.entries(doc.components)));

const table = (head, rows) =>
  [head, head.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

const code = (value) => `\`${value}\``;

const handle = (group, key) =>
  /^[a-z_]\w*$/i.test(key) ? `${group}.${key}` : `${group}["${key}"]`;

const roleGroup = (name) => {
  if (/^(content|fill|stroke)/.test(name)) return name.match(/^(content|fill|stroke)/)[1];
  if (name.startsWith("bgControl")) return "control";
  if (name === "bgInteractiveStrong" || name.startsWith("button")) return "action";
  if (name.endsWith("Material") || name === "windowWash") return "material";
  if (name.startsWith("bg")) return "surface";
  if (name === "chartSeries") return "data";

  return "utility";
};

const intents = { primary: "blue", success: "green", warning: "yellow", danger: "red" };

const typeGroups = {
  text: ["base", "prose", "lg", "code"],
  heading: ["xl", "2xl", "3xl"],
  caption: ["xs", "sm"],
};

const faces = {
  inter: "`type.uiFontInter`, the interface font, in every weight.",
  jetbrainsMono: "`type.codeFontJetbrainsMono`, for code when the app ships the font.",
  systemMono: "`type.codeFontSystem`, the system's monospace font and the default for code.",
};

const gapUses = {
  text: "A title over its detail, the lines of one label",
  icon: "An icon and its label, the parts of a chip, a title and its badge",
  toolbar: "Icon buttons in one cluster",
  controls: "Labelled controls in a row, the parts of a header row, a status line",
  stack: "Blocks in a card or form, a label and its field, the items of a list",
  section: "Sections inside a pane or dialog",
};

const insetUses = {
  chip: "A chip, tab or badge",
  row: "A list row, a header bar or a toolbar",
  box: "A code or output block, a small popup",
  card: "A card, a notice or an empty state",
};

const cap = (word) => word[0].toUpperCase() + word.slice(1);

let weightsShown = false;

const renderers = {
  Swatches: ({ group }) =>
    table(
      ["Role", "Light", "Dark"],
      Object.keys(platformColors.light)
        .filter((name) => roleGroup(name) === group)
        .map((name) => [
          code(`role.${name}`),
          code(platformColors.light[name]),
          code(platformColors.dark[name]),
        ]),
    ),
  Ramps: () =>
    `Each hue scopes the colour roles of what's inside it, such as \`surfaceTheme.blue\`: ${Object.keys(
      platformScopes.light,
    )
      .map(code)
      .join(", ")}.`,
  IntentSwatches: () =>
    table(
      ["Intent", "Hue", "Light ink", "Dark ink"],
      Object.entries(intents).map(([name, hue]) => [
        code(`intent.${name}`),
        name === "primary" ? `${hue}, or the accent the app sets` : hue,
        code(platformScopes.light[hue].contentSecondary),
        code(platformScopes.dark[hue].contentSecondary),
      ]),
    ),
  SpaceScale: () =>
    table(
      ["Token", "Size"],
      Object.entries(space).map(([key, value]) => [code(handle("space", key)), `${value}px`]),
    ),
  GapDecisions: () =>
    table(
      ["Token", "Size", "Between"],
      Object.entries(gap).map(([key, value]) => [
        code(handle("gap", key)),
        `${value}px`,
        gapUses[key],
      ]),
    ),
  InsetDecisions: () =>
    table(
      ["Tokens", "Block", "Inline", "Inside"],
      Object.entries(insetUses).map(([box, use]) => [
        `${code(handle("inset", `${box}Block`))}, ${code(handle("inset", `${box}Inline`))}`,
        `${inset[`${box}Block`]}px`,
        `${inset[`${box}Inline`]}px`,
        use,
      ]),
    ),
  TargetRows: () =>
    table(
      ["Part", "Mouse", "Touch"],
      [
        ["Least hit area", `${target.min}px`, `${target.minTouch}px`],
        ["Least gap between controls", `${target.gap}px`, `${target.gapTouch}px`],
      ],
    ),
  RadiusScale: () =>
    table(
      ["Token", "Radius"],
      Object.entries(radius).map(([key, value]) => [
        code(handle("radius", key)),
        key === "pill" ? "Fully round" : `${value}px`,
      ]),
    ),
  MotionScale: () =>
    table(
      ["Token", "Value"],
      Object.entries(motion).map(([key, value]) => [
        code(handle("motion", key)),
        typeof value === "number" ? `${value}ms` : code(value),
      ]),
    ),
  TypeScale: ({ group }) =>
    table(
      ["Token", "Size", "Line height"],
      typeGroups[group].map((step) => [
        code(handle("text", step)),
        `${text[step].fontSize}px`,
        `${text[step].lineHeight}px`,
      ]),
    ),
  TypeWeights: () => {
    if (weightsShown) return "";
    weightsShown = true;

    return table(
      ["Token", "Weight"],
      Object.entries(weight).map(([key, value]) => [code(`type.weight${cap(key)}`), value]),
    );
  },
  FontFace: ({ face }) => faces[face],
};

const vars = "`@nyte-ai/ui/styles/vars.stylex`";

const schema = "`@nyte-ai/ui/styles/schema.stylex`";

const foundations = [
  {
    name: "colour",
    title: "Colour",
    tokens: `\`role\` from ${vars}, and \`surfaceTheme\` and \`intent\` from \`@nyte-ai/ui/surface-theme\``,
    pages: ["foundations/colors"],
  },
  {
    name: "spacing",
    title: "Spacing",
    tokens: `\`gap\`, \`inset\` and \`space\` from ${schema} and \`hairline\` from \`@nyte-ai/ui/styles/hairline.stylex\``,
    pages: ["foundations/spacing"],
  },
  {
    name: "type",
    title: "Type",
    summary: "The type scale, weights and font families",
    tokens: `\`text\` from \`@nyte-ai/ui/styles/text.stylex\` and \`type\` from ${vars}`,
    pages: [
      "typography/typography",
      "typography/headings",
      "typography/caption",
      "typography/fonts",
    ],
  },
  {
    name: "radius",
    title: "Radius",
    tokens: `\`radius\` from ${schema}`,
    pages: ["foundations/radius"],
  },
  {
    name: "elevation",
    title: "Elevation",
    summary: "Five shadow steps, by what a surface floats over",
    tokens: `\`shadow\` from ${vars}`,
    pages: [],
  },
  {
    name: "motion",
    title: "Motion",
    tokens: `\`motion\` from ${vars}`,
    pages: ["foundations/motion"],
  },
  { name: "icons", title: "Icons", pages: ["foundations/icons"] },
  { name: "theming", title: "Theming", pages: ["foundations/theming"] },
];

async function readPage(page) {
  const source = await readFile(join(design, `${page}.mdx`), "utf8");
  const [, front, body] = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const field = (name) => front.match(new RegExp(`^${name}: "?(.*?)"?$`, "m"))[1];

  return {
    title: field("title"),
    description: field("description"),
    body: expandElements(body, `${page}.mdx`),
  };
}

function expandElements(body, file) {
  let fenced = false;

  const lines = body.split("\n").map((line) => {
    if (line.startsWith("```")) fenced = !fenced;
    if (fenced) return line;

    const element = line.match(/^<(\w+)((?:\s+\w+="[^"]*")*)\s*\/>$/);

    if (element) {
      const props = Object.fromEntries(
        [...element[2].matchAll(/(\w+)="([^"]*)"/g)].map(([, key, value]) => [key, value]),
      );

      if (!renderers[element[1]]) {
        throw new Error(`${file}: add a renderer for <${element[1]}> to scripts/skill.mjs`);
      }

      return renderers[element[1]](props);
    }

    return line.replaceAll(/\[([^\]]+)\]\(\/[^)]*\)/g, "$1");
  });

  return lines.join("\n");
}

const demote = (markdown) => markdown.replaceAll(/^(#+) /gm, "#$1 ");

const dropEmptySections = (markdown) =>
  markdown.replaceAll(/^(#+) .*\n+(?=\1 |#{1,2} |$(?![\s\S]))/gm, "");

const sentence = (summary) => summary.match(/^.*?\.(?=\s|$)/)[0];

const native = (entry) => exportsMap[`./${entry}`]?.["react-native"]?.endsWith(".native.tsx");

async function optional(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

const files = new Map();

const foundationLines = [];

for (const foundation of foundations) {
  const pages = [];

  for (const page of foundation.pages) pages.push(await readPage(page));

  const summary = foundation.summary ?? pages[0].description;
  const body =
    pages.length === 1
      ? pages[0].body
      : pages
          .map((page) => `## ${page.title}\n\n${page.description}.\n${demote(page.body)}`)
          .join("\n\n");
  const extra = expandElements(
    await optional(join(sources, `${foundation.name}.md`)),
    `${foundation.name}.md`,
  );
  const tokens = foundation.tokens ? `Import ${foundation.tokens}.\n\n` : "";

  files.set(
    `foundations/${foundation.name}.md`,
    dropEmptySections(`# ${foundation.title}\n\n${summary}.\n\n${tokens}${body.trim()}\n\n${extra}`)
      .replaceAll(/\n{3,}/g, "\n\n")
      .trim(),
  );
  foundationLines.push(`- [${foundation.title}](foundations/${foundation.name}.md): ${summary}.`);
}

const componentLines = [];

for (const { entry, doc } of docs) {
  const [title, ...rest] = docMarkdown(doc, 1).split("\n");

  files.set(
    `components/${entry}.md`,
    [title, "", `Import from \`@nyte-ai/ui/${entry}\`.`, ...rest].join("\n"),
  );
  componentLines.push(
    `- [${doc.title}](components/${entry}.md): ${sentence(doc.summary)}${native(entry) ? " React Native too." : ""}`,
  );
}

const themeValues = (mode) => {
  const color = platformColors[mode];
  const ink = platformScopes[mode];

  return [
    `page ${code(color.bgBase)}, chrome ${code(color.bgChrome)}, muted ${code(color.bgMuted)}, raised ${code(color.bgElevated)}`,
    `text ${code(color.contentPrimary)}, secondary ${code(color.contentSecondary)}, tertiary ${code(color.contentTertiary)}`,
    `border ${code(color.strokeTertiary)}, hairline ${code(color.strokeQuaternary)}`,
    `status ink ${Object.entries(intents)
      .map(([name, hue]) => `${name} ${code(ink[hue].contentSecondary)}`)
      .join(", ")}`,
  ].join("; ");
};

const durations = Object.values(motion).filter((value) => typeof value === "number");

const foundationValues = [
  `- **Type scale, size over line height in px.** ${Object.entries(text)
    .map(
      ([step, { fontSize, lineHeight }]) =>
        `${code(handle("text", step))} ${fontSize}/${lineHeight}`,
    )
    .join(", ")}.`,
  `- **Weights.** ${cap(
    Object.entries(weight)
      .map(([name, value]) => `${name} ${value}`)
      .join(", "),
  )}.`,
  `- **Light theme.** ${cap(themeValues("light"))}.`,
  `- **Dark theme.** ${cap(themeValues("dark"))}.`,
  `- **Spacing.** A 4px unit: ${Object.values(space).join(", ")}. Gaps and paddings name their decision: ${Object.entries(
    gap,
  )
    .map(([name, value]) => `${code(handle("gap", name))} ${value}`)
    .join(", ")}; ${Object.keys(insetUses)
    .map((box) => `${code(`inset.${box}*`)} ${inset[`${box}Block`]}/${inset[`${box}Inline`]}`)
    .join(", ")}.`,
  `- **Shape.** Radius ${Object.entries(radius)
    .map(([name, value]) => `${name === "pill" ? "fully round" : value} on ${name}s`)
    .join(
      ", ",
    )}. Hairlines are ${hairline}px. A surface sets its controls' shape once with \`ControlScope\`: pills on Settings pages, the composer and floating controls, corners in the workbench, toolbars and dialogs. A field takes its row's shape.`,
  `- **Targets.** A hit area is at least ${target.min}px for a mouse and ${target.minTouch}px for touch, with ${target.gap}px and ${target.gapTouch}px between two of them.`,
  `- **Motion.** ${durations.join(", ")}ms.`,
].join("\n");

files.set(
  "SKILL.md",
  (await readFile(join(sources, "skill.md"), "utf8"))
    .replace("<!-- values -->", foundationValues)
    .replace("<!-- foundations -->", `## Foundations\n\n${foundationLines.join("\n")}`)
    .replace(
      "<!-- components -->",
      `## Components\n\nImport each from the entry named like its page: \`components/alert-dialog.md\` documents \`@nyte-ai/ui/alert-dialog\`.\n\n${componentLines.join("\n")}`,
    )
    .trim(),
);

if (!check) {
  await rm(output, { recursive: true, force: true });

  for (const [path, content] of files) {
    await mkdir(join(output, path, ".."), { recursive: true });
    await writeFile(join(output, path), `${content}\n`);
  }

  process.exit(0);
}

const problems = [];

const onDisk = [
  "SKILL.md",
  ...(await readdir(join(output, "components")).catch(() => [])).map(
    (name) => `components/${name}`,
  ),
  ...(await readdir(join(output, "foundations")).catch(() => [])).map(
    (name) => `foundations/${name}`,
  ),
];

for (const path of new Set([...onDisk, ...files.keys()])) {
  const current = await optional(join(output, path));

  if (current !== `${files.get(path)}\n`) {
    problems.push(`skills/nds/${path} is out of date; run pnpm --dir packages/ui sync:skill`);
  }
}

const exported = new Set();

for (const file of await readdir(join(root, "src"), { recursive: true })) {
  if (!/\.tsx?$/.test(file)) continue;
  const source = await readFile(join(root, "src", file), "utf8");

  for (const [, name] of source.matchAll(
    /export (?:declare )?(?:async )?(?:function|const|let|type|interface|class) (\w+)/g,
  )) {
    exported.add(name);
  }
}

const foreign = new Set([
  "CSSProperties",
  "CollisionAvoidance",
  "Highlight",
  "ReactElement",
  "ReactNode",
  "StyleXStyles",
]);

const known = (name) =>
  parts.has(name) ||
  exported.has(name) ||
  [...parts.keys()].some((part) => part.startsWith(`${name}.`)) ||
  foreign.has(name);

const passthrough =
  /^(on[A-Z]\w*|aria-[\w-]+|data-[\w-]+|key|ref|children|className|style|id|role)$/;

function checkElement(path, tag, attributes) {
  const part = parts.get(tag);

  for (const [, name, value] of attributes.matchAll(/([\w-]+)(?:="([^"]*)"|=\{[^}]*\})?/g)) {
    const prop = part.props?.[name];

    if (prop === undefined && !passthrough.test(name)) {
      problems.push(`skills/nds/${path}: <${tag}> documents no prop \`${name}\``);
    } else if (prop?.values && value !== undefined && !(value in prop.values)) {
      problems.push(`skills/nds/${path}: <${tag} ${name}> takes no "${value}"`);
    }
  }
}

for (const [path, content] of files) {
  for (const [specifier] of content.matchAll(/@nyte-ai\/ui\/[\w./-]*[\w]/g)) {
    const subpath = `.${specifier.slice("@nyte-ai/ui".length)}`;
    const matches = Object.keys(exportsMap).some((key) =>
      key.endsWith("/*") ? subpath.startsWith(key.slice(0, -1)) : key === subpath,
    );

    if (!matches) problems.push(`skills/nds/${path}: ${specifier} isn't exported by package.json`);
  }

  for (const [, name] of content.matchAll(/`([A-Z]\w*(?:\.[A-Z]\w*)?)`/g)) {
    if (!known(name)) problems.push(`skills/nds/${path}: \`${name}\` names nothing NDS exports`);
  }

  for (const [, names] of content.matchAll(/import \{([^}]*)\} from "@nyte-ai\/ui\/[^"]*"/g)) {
    for (const name of names.split(",").map((item) => item.trim().replace(/^type /, ""))) {
      if (name !== "" && !known(name)) {
        problems.push(`skills/nds/${path}: imports ${name}, which NDS doesn't export`);
      }
    }
  }

  for (const [, tag, attributes] of content.matchAll(
    /<([A-Z]\w*(?:\.[A-Z]\w*)?)((?:\s+[\w-]+(?:="[^"]*"|=\{[^}]*\})?)*)\s*\/?>/g,
  )) {
    if (parts.has(tag)) checkElement(path, tag, attributes);
  }
}

if (problems.length > 0) {
  console.error(
    `${problems.join("\n")}\nFix the text in packages/ui/scripts/skill, apps/web/content/design or the entry's doc file, then run pnpm --dir packages/ui sync:skill.`,
  );
  process.exit(1);
}
