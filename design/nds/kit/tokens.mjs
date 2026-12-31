import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { props } from "@stylexjs/stylex";
import { chromium } from "@playwright/test";
import { colors, colorToken, stylePage } from "./colors.mjs";
import {
  appearance,
  avatar,
  button,
  command,
  control,
  glyph,
  intent,
  menu,
  radius,
  role,
  row,
  space,
  surfaceTheme,
  target,
} from "./out/surface-theme.js";

const roles = [...Object.values(role), appearance.focusColor].filter(
  (ref) => !ref.startsWith("var(--nyte-layer-"),
);
const intentRoles = [
  role.contentSecondary,
  role.contentAccent,
  role.fillTertiary,
  role.strokeTertiary,
  role.buttonFill,
];
const steps = [
  0, 5, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 145, 150,
];

await using browser = await chromium.launch();
const light = await stylePage(browser, "light");
const dark = await stylePage(browser, "dark");
const tokenName = (ref) => ref.slice("var(--nyte-".length, -1);
const block = (name, rows, from = "") =>
  `export ${name} = tokens${from} {\n${rows.map(([key, value]) => `  ${key.replaceAll("_", "-")}: ${value}`).join(",\n")}\n}\n`;
const note =
  "// Written by kit/tokens.mjs from packages/ui. Change the code, then run kit/build.sh.\n";

async function schemeFile(page, suffix) {
  const parts = [];
  const add = (name, list) => {
    if (suffix === "") parts.push(`@variants(dark.${name}-dark)\n${block(name, list)}`);
    else parts.push(block(`${name}${suffix}`, list, ` : base.${name}`));
  };
  const resolveRoles = async (refs, className) => {
    const values = await colors(page, refs, className);
    return refs.map((ref, index) => [tokenName(ref), colorToken(values[index])]);
  };
  add("role", await resolveRoles(roles));
  for (const [name, theme] of Object.entries(intent)) {
    add(`intent-${name}`, await resolveRoles(intentRoles, props(theme).className));
  }
  const tints = [];
  for (const [name, theme] of Object.entries(surfaceTheme)) {
    const [accent] = await colors(page, [role.contentAccent], props(theme).className);
    tints.push([name, colorToken(accent)]);
  }
  add("tint", tints);
  return parts.join("\n");
}

const out = (file, text) => writeFile(resolve(import.meta.dirname, "../tokens", file), text);

await out(
  "color.elyx",
  `import "./color-dark.elyx" as dark\n\n${note}${await schemeFile(light, "")}`,
);
await out(
  "color-dark.elyx",
  `import "./color.elyx" as base\n\n@context(appearance=dark)\nfile {}\n\n${note}${await schemeFile(dark, "-dark")}`,
);

const ramps = [];
const ramp = steps.map((step) => `var(--nyte-theme-${step})`);
for (const [name, theme] of Object.entries(surfaceTheme)) {
  const values = await colors(light, ramp, props(theme).className);
  ramps.push(
    block(
      `hue-${name}`,
      steps.map((step, index) => [`step-${step}`, colorToken(values[index])]),
    ),
  );
}
await out(
  "hue.elyx",
  `${note}// Each hue's ramp. surfaceTheme.<hue> scopes the roles inside it to one.\n${ramps.join("\n")}`,
);

const measured = (entries) =>
  light.evaluate((pairs) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.position = "absolute";
    return pairs.map(([key, value]) => {
      probe.style.width = value;
      return [key, getComputedStyle(probe).width];
    });
  }, entries);
const sizes = [control, glyph, avatar, row, menu, command, target, button]
  .flatMap(Object.values)
  .map((ref) => [tokenName(ref), ref]);
await out(
  "size.elyx",
  `${note}${[
    block("space", await measured(Object.entries(space))),
    block("radius", await measured(Object.entries(radius))),
    block("size", await measured(sizes)),
  ].join("\n")}`,
);

const TYPE = {
  xs: "xs",
  sm: "sm",
  base: "base",
  prose: "base",
  code: "code",
  lg: "lg",
  xl: "xl",
  "2xl": "2xl",
  "3xl": "3xl",
};
const sized = await measured(
  Object.entries(TYPE).map(([key, size]) => [key, `var(--nyte-font-size-${size})`]),
);
const led = await measured(Object.keys(TYPE).map((key) => [key, `var(--nyte-line-height-${key})`]));
const { weights, tracking } = await light.evaluate(() => {
  const css = getComputedStyle(document.documentElement);
  const styles = new Map([
    ["400", "Regular"],
    ["450", "Medium"],
    ["500", "Medium"],
    ["600", "SemiBold"],
  ]);
  const weights = ["regular", "semimedium", "medium", "semibold"].map((name) => {
    const value = css.getPropertyValue(`--nyte-font-weight-${name}`).trim();
    const style = styles.get(value);
    if (!style) throw new Error(`No Inter style for ${name} weight ${value}`);
    return [name, JSON.stringify(style)];
  });
  const tracking = ["base", "lg"].map((name) => {
    const value = css.getPropertyValue(`--nyte-letter-spacing-${name}`).trim();
    if (!/^-?\d*\.?\d+em$/u.test(value)) {
      throw new Error(`Expected em for ${name} letter spacing, got ${value}`);
    }
    return [name, `${Number.parseFloat(value) * 100}%`];
  });
  return { weights, tracking };
});
await out(
  "type.elyx",
  `${note}${[
    `export family = tokens {\n  sans: "Inter",\n  inter: "Inter Variable",\n  mono: "Menlo"\n}\n`,
    `// Font sizes, in points.\n${block(
      "font-size",
      sized.map(([key, value]) => [`text-${key}`, Number.parseFloat(value)]),
    )}`,
    `// Line heights, as multiples of the font size.\n${block(
      "leading",
      led.map(([key, value], index) => [
        `text-${key}`,
        (Number.parseFloat(value) / Number.parseFloat(sized[index][1])).toFixed(3),
      ]),
    )}`,
    block("weight", weights),
    block("letter-spacing", tracking),
  ].join("\n")}`,
);

console.log("tokens written");
