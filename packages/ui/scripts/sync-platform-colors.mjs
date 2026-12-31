import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readGroups } from "./tokens.mjs";

const outputPath = join(import.meta.dirname, "..", "src", "platform-colors.ts");

const rampsPath = join(import.meta.dirname, "..", "src", "platform-ramps.ts");

const nativePath = join(import.meta.dirname, "..", "src", "tokens.native.ts");

const scalePath = join(import.meta.dirname, "..", "src", "platform-scale.ts");

const check = process.argv.includes("--check");

const tokenDirectory = join(import.meta.dirname, "..", "src", "styles");

const themeGroups = await readGroups(join(tokenDirectory, "theme.stylex.ts"));

const theme = themeGroups.get("theme").values;

const roleGroups = await readGroups(join(tokenDirectory, "roles.stylex.ts"));

const roles = roleGroups.get("roles").values;

const tinted = roleGroups.get("tinted").values;

const tokenGroups = await readGroups(join(tokenDirectory, "tokens.stylex.ts"));

const sizing = ["transparency", "typography", "spacing", "components"].map(
  (name) => tokenGroups.get(name).values,
);

const schema = await readGroups(join(tokenDirectory, "schema.stylex.ts"));

const defaults = (group) =>
  Object.entries(group).map(([name, value]) => [name, value.default ?? value]);

const neutralDeclarations = Object.fromEntries([theme, roles, ...sizing].flatMap(defaults));

let declared = neutralDeclarations;

const nonColors = new Set([
  "--nyte-layer-hover",
  "--nyte-layer-pressed",
  "--nyte-shadow-lifted",
  "--nyte-shadow-md-outline",
  "--nyte-tint-swatch",
]);

const colorKey = (name) =>
  name
    .slice("--nyte-".length)
    .split("-")
    .map((part, index) => (index === 0 ? part : part[0].toUpperCase() + part.slice(1)))
    .join("");

const splitArguments = (source) => {
  const parts = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];

    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
    else if (character === "," && depth === 0) {
      parts.push(source.slice(start, index));
      start = index + 1;
    }
  }

  parts.push(source.slice(start));

  return parts.map((part) => part.trim());
};

const callArguments = (value, name) => {
  if (!value.startsWith(`${name}(`) || !value.endsWith(")")) return undefined;

  return splitArguments(value.slice(name.length + 1, -1));
};

const toLinear = (channel) =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

const fromLinear = (channel) =>
  channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;

const parseHex = (value) => {
  const match = value.match(/^#([\da-f]{6})([\da-f]{2})?$/i);

  if (!match) return undefined;

  const [red, green, blue] = [0, 2, 4].map((at) =>
    toLinear(Number.parseInt(match[1].slice(at, at + 2), 16) / 255),
  );

  return {
    red,
    green,
    blue,
    alpha: match[2] === undefined ? 1 : Number.parseInt(match[2], 16) / 255,
  };
};

const parseLab = (value) => {
  const match = value.match(
    /^lab\(\s*([\d.-]+)%\s+([\d.e-]+)\s+([\d.e-]+)\s*(?:\/\s*([\d.]+)\s*)?\)$/,
  );

  if (!match) return undefined;

  const [lightness, a, b] = match.slice(1, 4).map(Number.parseFloat);
  const fy = (lightness + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const epsilon = 216 / 24_389;
  const kappa = 24_389 / 27;
  const inverse = (f) => (f ** 3 > epsilon ? f ** 3 : (116 * f - 16) / kappa);
  const x = (inverse(fx) * 0.3457) / 0.3585;
  const y = lightness > kappa * epsilon ? fy ** 3 : lightness / kappa;
  const z = (inverse(fz) * (1 - 0.3457 - 0.3585)) / 0.3585;

  const d65 = [
    0.955473421488075 * x - 0.02309845494876471 * y + 0.06325924320057072 * z,
    -0.0283697093338637 * x + 1.0099953980813041 * y + 0.021041441191917323 * z,
    0.012314014864481998 * x - 0.020507649298898964 * y + 1.330365926242124 * z,
  ];

  return {
    red: 3.2409699419045226 * d65[0] - 1.537383177570094 * d65[1] - 0.4986107602930034 * d65[2],
    green:
      -0.9692436362808796 * d65[0] + 1.8759675015077202 * d65[1] + 0.04155505740717559 * d65[2],
    blue: 0.05563007969699366 * d65[0] - 0.20397695888897652 * d65[1] + 1.0569715142428786 * d65[2],
    alpha: match[4] === undefined ? 1 : Number.parseFloat(match[4]),
  };
};

const toOklch = ({ red, green, blue, alpha }) => {
  const cube = (value) => Math.cbrt(value);
  const l = cube(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const m = cube(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const s = cube(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(a, b),
    h: Math.atan2(b, a),
    alpha,
  };
};

const fromOklch = ({ l, c, h, alpha }) => {
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;

  return {
    red: 4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    green: -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    blue: -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
    alpha,
  };
};

const expand = (expression, trail) =>
  expression.replaceAll(/var\((--[a-z0-9-]+)\)/g, (_, name) => {
    if (declared[name] === undefined) throw new Error(`${trail.at(-1)}: ${name} is undeclared`);

    return `(${expand(declared[name], trail)})`;
  });

const evaluate = (expression, trail) => {
  const tokens = expand(expression, trail)
    .replaceAll(/%|px/g, "")
    .match(/[a-z]+\(|[\d.]+|[-+*/(),]|up/g);

  let at = 0;

  const primary = () => {
    const token = tokens[at++];

    if (token === "(" || token === "calc(") {
      const inner = sum();
      at += 1;

      return inner;
    }

    if (token === "max(" || token === "min(" || token === "round(") {
      if (token === "round(") at += 2;
      const values = [sum()];

      while (tokens[at++] === ",") values.push(sum());

      return token === "round("
        ? Math.ceil(values[0] / values[1]) * values[1]
        : Math[token.slice(0, 3)](...values);
    }

    return Number.parseFloat(token);
  };

  const product = () => {
    let value = primary();

    while (tokens[at] === "*" || tokens[at] === "/") {
      value = tokens[at++] === "*" ? value * primary() : value / primary();
    }

    return value;
  };

  const sum = () => {
    let value = product();

    while (tokens[at] === "+" || tokens[at] === "-") {
      value = tokens[at++] === "+" ? value + product() : value - product();
    }

    return value;
  };

  return sum();
};

const numeric = (text, trail) => {
  const inner = callArguments(text, "calc");

  return inner === undefined ? Number.parseFloat(text) : evaluate(inner[0], trail);
};

const relativeOklch = (value, mode, trail) => {
  if (!/^okl(ch|ab)\(from /.test(value) || !value.endsWith(")")) return undefined;
  const words = [];
  let depth = 0;
  let start = 0;
  const body = value.slice(6, -1);

  for (let index = 0; index < body.length; index += 1) {
    const character = body[index];

    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
    else if (character === " " && depth === 0) {
      if (index > start) words.push(body.slice(start, index));
      start = index + 1;
    }
  }

  words.push(body.slice(start));

  if (words[0] !== "from" || !["c h", "a b"].includes(`${words[3]} ${words[4]}`)) return undefined;
  const origin = toOklch(resolve(words[1], mode, trail));
  const bound = words[2].match(/^(min|max)\(l, ([\d.]+)\)$/);

  const lightness =
    words[2] === "l"
      ? origin.l
      : bound
        ? Math[bound[1]](origin.l, Number.parseFloat(bound[2]))
        : origin.l * Number.parseFloat(words[2].match(/\* ([\d.]+)/)[1]);

  const alpha =
    words[5] === undefined
      ? origin.alpha
      : Math.min(1, origin.alpha + Number.parseFloat(words[6].match(/\+ ([\d.]+)/)[1]));

  return fromOklch({ ...origin, l: lightness, alpha });
};

const mixColors = (first, firstWeight, second, secondWeight) => {
  const total = firstWeight + secondWeight;
  const [share, rest] = [firstWeight / total, secondWeight / total];
  const alpha = first.alpha * share + second.alpha * rest;

  const encode = (color) => ({
    red: fromLinear(color.red),
    green: fromLinear(color.green),
    blue: fromLinear(color.blue),
  });

  const [from, to] = [encode(first), encode(second)];

  const channel = (key) =>
    alpha === 0
      ? 0
      : toLinear((from[key] * first.alpha * share + to[key] * second.alpha * rest) / alpha);

  return { red: channel("red"), green: channel("green"), blue: channel("blue"), alpha };
};

const parseOperand = (operand, trail) => {
  const match = operand.match(/^(.*?)\s+((?:calc\(.*\))|[\d.]+%)$/);

  if (!match) return { color: operand, weight: undefined };

  return { color: match[1], weight: numeric(match[2].replace(/%$/, ""), trail) };
};

const parseOklch = (value) => {
  const match = value.match(/^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/);

  if (!match) return undefined;

  return fromOklch({
    l: Number.parseFloat(match[1]) / 100,
    c: Number.parseFloat(match[2]),
    h: (Number.parseFloat(match[3]) * Math.PI) / 180,
    alpha: match[4] === undefined ? 1 : Number.parseFloat(match[4]),
  });
};

const resolve = (expression, mode, trail) => {
  const value = expression.trim();

  if (value === "transparent") return { red: 0, green: 0, blue: 0, alpha: 0 };

  const color =
    parseHex(value) ?? parseLab(value) ?? parseOklch(value) ?? relativeOklch(value, mode, trail);

  if (color !== undefined) return color;

  const reference = callArguments(value, "var");

  if (reference !== undefined) {
    const [name] = reference;

    if (reference.length !== 1 || declared[name] === undefined) {
      throw new Error(`${trail.at(-1)}: ${value} names no declared token`);
    }

    if (trail.includes(name)) throw new Error(`${name} refers back to itself`);

    return resolve(declared[name], mode, [...trail, name]);
  }

  const appearances = callArguments(value, "light-dark");

  if (appearances !== undefined) {
    if (appearances.length !== 2) throw new Error(`${trail.at(-1)}: ${value} needs two colors`);

    return resolve(mode === "light" ? appearances[0] : appearances[1], mode, trail);
  }

  const mix = callArguments(value, "color-mix");

  if (mix !== undefined) {
    const [space, ...operands] = mix;

    if (space !== "in srgb" || operands.length !== 2) {
      throw new Error(`${trail.at(-1)}: ${value} is not an srgb mix of two colors`);
    }

    const [first, second] = operands.map((operand) => parseOperand(operand, trail));
    const firstWeight = first.weight ?? (second.weight === undefined ? 50 : 100 - second.weight);
    const secondWeight = second.weight ?? 100 - firstWeight;

    return mixColors(
      resolve(first.color, mode, trail),
      firstWeight,
      resolve(second.color, mode, trail),
      secondWeight,
    );
  }

  throw new Error(`${trail.at(-1)}: ${value} does not resolve to a color`);
};

const formatHex = (color) => {
  const byte = (value) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, "0");

  const encoded = [color.red, color.green, color.blue].map(fromLinear);
  const opaque = `#${encoded.map(byte).join("")}`;

  return color.alpha >= 1 ? opaque : `${opaque}${byte(color.alpha)}`;
};

const colorNames = Object.keys(roles).filter((name) => !nonColors.has(name));

const scopedColorNames = colorNames.filter(
  (name) =>
    /^--nyte-(content|fill|stroke)-/.test(name) ||
    [
      "--nyte-bg-interactive-strong",
      "--nyte-bg-control-selected",
      "--nyte-button-fill",
      "--nyte-chart-series",
    ].includes(name),
);

const rampSteps = Object.keys(theme)
  .map((name) => /^--nyte-theme-(\d+)$/.exec(name)?.[1])
  .filter((step) => step !== undefined);

const scheme = (mode, names) =>
  names
    .map((name) => `    ${colorKey(name)}: "${formatHex(resolve(declared[name], mode, [name]))}",`)
    .join("\n");

const neutralOutput = `export const platformColors = {\n  light: {\n${scheme("light", colorNames)}\n  },\n  dark: {\n${scheme("dark", colorNames)}\n  },\n} as const;\n`;

const hues = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
  "teal",
];

const scopedScheme = (mode) =>
  hues
    .map((hue) => {
      declared = {
        ...neutralDeclarations,
        ...Object.fromEntries(defaults(themeGroups.get(hue).values)),
        ...Object.fromEntries(defaults(tinted)),
      };

      return `    ${hue}: {\n${scheme(mode, scopedColorNames)
        .split("\n")
        .map((line) => `  ${line}`)
        .join("\n")}\n    },`;
    })
    .join("\n");

const scopesOutput = `export const platformScopes = {\n  light: {\n${scopedScheme("light")}\n  },\n  dark: {\n${scopedScheme("dark")}\n  },\n} as const;\n`;

const ramp = (mode, prefix) =>
  rampSteps
    .map(
      (step) =>
        `      "${step}": "${formatHex(resolve(declared[`${prefix}${step}`], mode, [`${prefix}${step}`]))}",`,
    )
    .join("\n");

const rampsOutput = `export const platformRamps = {\n${hues
  .map((hue) => {
    declared = {
      ...neutralDeclarations,
      ...Object.fromEntries(defaults(themeGroups.get(hue).values)),
    };

    return `  ${hue}: {\n    opaque: {\n${ramp("light", "--nyte-theme-")}\n    },\n    translucentLight: {\n${ramp("light", "--nyte-theme-translucent-")}\n    },\n    translucentDark: {\n${ramp("dark", "--nyte-theme-translucent-")}\n    },\n  },`;
  })
  .join("\n")}\n} as const;\n`;

declared = neutralDeclarations;

const property = (key) => (/^[a-z]\w*$/i.test(key) ? key : `"${key}"`);

const lengths = (group) =>
  Object.entries(schema.get(group).values)
    .map(([key, value]) => `  ${property(key)}: ${evaluate(value, [key])},`)
    .join("\n");

const textSteps = ["xs", "sm", "base", "prose", "lg", "xl", "2xl", "3xl", "code"];

const textScale = textSteps
  .map((step) => {
    const fontSize = evaluate(`var(--nyte-font-size-${step === "prose" ? "base" : step})`, [step]);
    const lineHeight = evaluate(`var(--nyte-line-height-${step})`, [step]);
    const tracking = ["lg", "xl", "2xl", "3xl"].includes(step) ? "lg" : "base";
    const em = Number.parseFloat(declared[`--nyte-letter-spacing-${tracking}`]);
    const letterSpacing = Math.round(em * fontSize * 1000) / 1000 || 0;

    return `  ${property(step)}: { fontSize: ${fontSize}, lineHeight: ${lineHeight}, letterSpacing: ${letterSpacing} },`;
  })
  .join("\n");

const schemes = (entries) =>
  entries.map(([key, light, dark]) => `  ${key}: scheme("${light}", "${dark}"),`).join("\n");

declared = neutralDeclarations;

const roleSchemes = schemes(
  colorNames.map((name) => [
    colorKey(name),
    formatHex(resolve(declared[name], "light", [name])),
    formatHex(resolve(declared[name], "dark", [name])),
  ]),
);

const tintRoles = ["--nyte-content-accent", "--nyte-content-secondary", "--nyte-fill-tertiary"];

const tintSchemes = schemes(
  hues.flatMap((hue) => {
    declared = {
      ...neutralDeclarations,
      ...Object.fromEntries(defaults(themeGroups.get(hue).values)),
      ...Object.fromEntries(defaults(tinted)),
    };

    return tintRoles.map((name) => [
      `${hue}${colorKey(name).replace(/^./, (first) => first.toUpperCase())}`,
      formatHex(resolve(declared[name], "light", [name])),
      formatHex(resolve(declared[name], "dark", [name])),
    ]);
  }),
);

declared = neutralDeclarations;

const elevation = tokenGroups.get("elevation").values;

const shadowSchemes = ["sm", "lg"]
  .map((step) => {
    const value = elevation[`--nyte-shadow-${step}`];
    const pick = (side) =>
      value.replaceAll(/light-dark\(([^,]+), ([^)]+)\)/g, (_, light, dark) =>
        side === 0 ? light : dark,
      );

    return `  ${step}: scheme(\n    "${pick(0)}",\n    "${pick(1)}",\n  ),`;
  })
  .join("\n");

const hairlineWidth = Number.parseFloat(
  tokenGroups.get("strokeWidth").values["--nyte-hairline-width"],
);

const nativeOutput = `import { css } from "react-strict-dom";

import { platformColors } from "./platform-colors.ts";

const DARK = "@media (prefers-color-scheme: dark)";

const scheme = (light: string, dark: string) => ({ default: light, [DARK]: dark }) as const;

const roleSchemes = {
${roleSchemes}
};

const tintSchemes = {
${tintSchemes}
};

const shadowSchemes = {
${shadowSchemes}
};

/** NDS colour roles as hex, by colour scheme, for native props that can't read variables. */
export const colors = platformColors;

/** NDS colour roles as React Strict DOM variables that follow the colour scheme. */
export const role = css.defineVars(roleSchemes);

/** Each hue's accent ink, secondary ink and quiet fill, such as \`greenContentAccent\`, as variables. */
export const tint = css.defineVars(tintSchemes);

/** NDS's small and large drop shadows as variables that follow the colour scheme. */
export const shadow = css.defineVars(shadowSchemes);

const pin = (vars: object, values: Readonly<Record<string, { readonly [DARK]: string }>>) =>
  Object.entries(vars).map(([key, variable]: [string, unknown]) => [
    String(variable).slice("var(--".length, -1),
    values[key]?.[DARK],
  ]);

/**
 * \`role\`, \`tint\` and \`shadow\` held at their dark values, for a \`contexts.ThemeProvider\` that
 * draws its subtree dark whatever the system appearance.
 */
export const darkProperties: Readonly<Record<string, string>> = Object.fromEntries([
  ...pin(role, roleSchemes),
  ...pin(tint, tintSchemes),
  ...pin(shadow, shadowSchemes),
]);

export * from "./platform-scale.ts";
`;

const motion = tokenGroups.get("motion").values;

const durations = Object.entries(motion)
  .filter(([name]) => name.startsWith("--nyte-duration-"))
  .map(([name, value]) => `  ${colorKey(name)}: ${Number.parseFloat(value)},`)
  .join("\n");

const easings = Object.entries(motion)
  .filter(([name]) => name.startsWith("--nyte-easing-"))
  .map(([name, value]) => `  ${colorKey(name).replace("easing", "ease")}: "${value}",`)
  .join("\n");

const weights = Object.entries(tokenGroups.get("typography").values)
  .filter(([name]) => name.startsWith("--nyte-font-weight-"))
  .map(([name, value]) => `  ${name.slice("--nyte-font-weight-".length)}: ${value},`)
  .join("\n");

const targets = ["min", "gap"]
  .map((name) => {
    const value = tokenGroups.get("components").values[`--nyte-target-${name}`];
    const coarse = value["@media (pointer: coarse)"];

    return `  ${name}: ${Number.parseFloat(value.default)},\n  ${name}Touch: ${Number.parseFloat(coarse)},`;
  })
  .join("\n");

const scaleOutput = `/**
 * NDS spacing, in pixels on the web and points in React Native. A step's number times 4 is its
 * size, so \`s2\` is 8.
 */
export const space = {
${lengths("space")}
} as const;

/** NDS gaps between children, named by what they separate, as \`gap\` on the web. */
export const gap = {
${lengths("gap")}
} as const;

/** NDS paddings inside a box, a block and an inline part per box, as \`inset\` on the web. */
export const inset = {
${lengths("inset")}
} as const;

/** NDS corner radii, named as \`radius\` on the web. */
export const radius = {
${lengths("radius")}
} as const;

/** NDS icon sizes, named as \`glyph\` on the web. */
export const glyph = {
${lengths("glyph")}
} as const;

/** NDS avatar sizes, named as \`avatar\` on the web. */
export const avatar = {
${lengths("avatar")}
} as const;

/** The width of NDS's thin lines and borders. */
export const hairline = ${hairlineWidth};

/** NDS type sizes: each step's font size, line height and letter spacing. */
export const text = {
${textScale}
} as const;

/** NDS font weights. */
export const weight = {
${weights}
} as const;

/** NDS durations in milliseconds and easing curves, named as \`motion\` on the web. */
export const motion = {
${durations}
${easings}
} as const;

/**
 * The smallest hit area and the smallest gap between two hit areas: \`min\` and \`gap\` for a mouse,
 * \`minTouch\` and \`gapTouch\` for touch.
 */
export const target = {
${targets}
} as const;
`;

const outputs = [
  [outputPath, `${neutralOutput}\n${scopesOutput}`],
  [rampsPath, rampsOutput],
  [nativePath, nativeOutput],
  [scalePath, scaleOutput],
];

for (const [path, generated] of outputs) {
  if (check) {
    const current = await readFile(path, "utf8");

    if (current !== generated) {
      throw new Error(`${path} is stale; run pnpm --filter @nyte-ai/ui sync:tokens`);
    }
  } else {
    await writeFile(path, generated);
  }
}
