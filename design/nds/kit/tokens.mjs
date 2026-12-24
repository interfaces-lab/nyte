// Resolves NDS's tokens in Chromium, in both schemes, and writes them as Elyx tokens. The names are the CSS ones
// without --nyte-, so role.content-primary is role.contentPrimary in code.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const here = import.meta.dirname;
const styles = resolve(here, "../../../packages/ui/src/styles");
const css = await readFile(resolve(here, "out/nds.css"), "utf8");
const { surfaceTheme, intent } = await import(resolve(here, "out/surface-theme.js"));

/** The custom properties one exported group of a style file reads. */
async function group(file, name) {
  const source = await readFile(resolve(styles, file), "utf8");
  const body = source.slice(source.indexOf(`export const ${name} = `));
  return [...new Set(body.slice(0, body.indexOf("\n});")).match(/--nyte-[\w-]+/gu))];
}

const roles = (await group("vars.stylex.ts", "role"))
  .filter((name) => !name.startsWith("--nyte-layer-")) // Gradients.
  .concat("--nyte-focus-color");
/** A theme is a StyleX style, or a list of them. */
const classOf = (theme) =>
  Object.entries(Object.assign({}, ...[theme].flat(9)))
    .filter(([key]) => key !== "$$css")
    .map(([, value]) => value)
    .join(" ");
const hues = Object.entries(surfaceTheme).map(([name, theme]) => [name, classOf(theme)]);
const intents = Object.entries(intent).map(([name, theme]) => [name, classOf(theme)]);
const steps = [0, 5, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 145, 150];

const browser = await chromium.launch();

async function read(scheme) {
  const page = await browser.newPage({ colorScheme: scheme });
  await page.setContent(
    `<!doctype html><html data-platform="darwin" data-display-mode="${scheme}" style="color-scheme:${scheme};--nyte-reduce-transparency:1"><head><style>${css}</style></head><body></body></html>`,
  );
  const colors = (names, className) =>
    page.evaluate(
      ([list, scope]) => {
        const probe = document.body.appendChild(document.createElement("i"));
        probe.className = scope;
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        return list.map((name) => {
          const child = probe.appendChild(document.createElement("b"));
          child.style.color = `var(${name})`;
          canvas.clearRect(0, 0, 1, 1);
          canvas.fillStyle = getComputedStyle(child).color;
          canvas.fillRect(0, 0, 1, 1);
          const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
          return `#${[r, g, b, ...(a === 255 ? [] : [a])].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
        });
      },
      [names, className],
    );
  const lengths = (values) =>
    page.evaluate((list) => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.position = "absolute";
      return list.map((value) => {
        probe.style.width = value;
        return getComputedStyle(probe).width;
      });
    }, values);
  return { colors, lengths };
}

const light = await read("light");
const dark = await read("dark");
const short = (name) => name.replace("--nyte-", "").replaceAll("_", "-");
const block = (name, rows, from = "") =>
  `export ${name} = tokens${from} {\n${rows.map(([key, value]) => `  ${key}: ${value}`).join(",\n")}\n}\n`;
const INTENT = ["--nyte-content-secondary", "--nyte-content-accent", "--nyte-fill-tertiary", "--nyte-stroke-tertiary", "--nyte-button-fill"];
const note = "// Written by kit/tokens.mjs from packages/ui. Change the code, then run kit/build.sh.\n";

async function schemeFile(page, suffix) {
  const from = (name) => (suffix === "" ? "" : ` : base.${name}`);
  const parts = [];
  const rows = async (names, className) => {
    const values = await page.colors(names, className);
    return names.map((name, index) => [short(name), values[index]]);
  };
  const add = (name, list) => {
    if (suffix === "") parts.push(`@variants(dark.${name}-dark)\n${block(name, list)}`);
    else parts.push(block(`${name}${suffix}`, list, from(name)));
  };
  add("role", await rows(roles, ""));
  for (const [name, className] of intents) add(`intent-${name}`, await rows(INTENT, className));
  return parts.join("\n");
}

const out = (file, text) => writeFile(resolve(here, "../tokens", file), text);

await out("color.elyx", `import "./color-dark.elyx" as dark\n\n${note}${await schemeFile(light, "")}`);
await out(
  "color-dark.elyx",
  `import "./color.elyx" as base\n\n@context(appearance=dark)\nfile {}\n\n${note}${await schemeFile(dark, "-dark")}`,
);

const ramps = [];
for (const [name, className] of hues) {
  const values = await light.colors(steps.map((step) => `--nyte-theme-${String(step)}`), className);
  ramps.push(block(`hue-${name}`, steps.map((step, index) => [`step-${String(step)}`, values[index]])));
}
await out("hue.elyx", `${note}// Each hue's ramp. surfaceTheme.<hue> scopes the roles inside it to one.\n${ramps.join("\n")}`);

const SPACE = { px: "1px", "s0-5": 0.5, s1: 1, "s1-5": 1.5, s2: 2, "s2-5": 2.5, s3: 3, s4: 4, s5: 5, s6: 6, s8: 8 };
const measured = async (entries) => {
  const values = await light.lengths(entries.map(([, value]) => value));
  return entries.map(([key], index) => [key, values[index]]);
};
const named = async (file, name) => (await group(file, name)).map((one) => [short(one), `var(${one})`]);
const space = await measured(
  Object.entries(SPACE).map(([key, value]) => [key, typeof value === "string" ? value : `calc(var(--nyte-space-unit) * ${String(value)})`]),
);
const sizes = [];
for (const name of ["control", "glyph", "avatar", "row", "menu", "command", "target"]) sizes.push(...(await named("schema.stylex.ts", name)));
const source = await readFile(resolve(styles, "schema.stylex.ts"), "utf8");
const radii = [...source.slice(source.indexOf("export const radius")).split("});")[0].matchAll(/(\w+): "([^"]+)"/gu)].map(([, key, value]) => [key, value]);
await out(
  "size.elyx",
  `${note}${[block("space", space), block("radius", await measured(radii)), block("size", (await measured(sizes)).filter(([, value]) => value !== "0px"))].join("\n")}`,
);

const TYPE = { xs: "xs", sm: "sm", base: "base", prose: "base", code: "code", lg: "lg", xl: "xl", "2xl": "2xl", "3xl": "3xl" };
const sized = await measured(Object.entries(TYPE).map(([key, size]) => [key, `var(--nyte-font-size-${size})`]));
const led = await measured(Object.keys(TYPE).map((key) => [key, `var(--nyte-line-height-${key})`]));
await out(
  "type.elyx",
  `${note}${[
    `export family = tokens {\n  sans: "Inter",\n  mono: "Menlo"\n}\n`,
    `// Font sizes, in points.\n${block("font-size", sized.map(([key, value]) => [`text-${key}`, Number.parseFloat(value)]))}`,
    `// Line heights, as multiples of the font size.\n${block("leading", led.map(([key, value], index) => [`text-${key}`, (Number.parseFloat(value) / Number.parseFloat(sized[index][1])).toFixed(3)]))}`,
  ].join("\n")}`,
);

await browser.close();
console.log("tokens written");
