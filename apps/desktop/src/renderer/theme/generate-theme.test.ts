import { platformRamps } from "@nyte-ai/ui/platform-ramps";
import { describe, expect, test } from "vitest";
import { composite, contrastRatio, difference, parseHex } from "./color.ts";
import type { Oklch } from "./color.ts";
import {
  BASE_LIMITS,
  FOCUS_CONTRAST,
  NYTE_INPUTS,
  ON_ACCENT_CONTRAST,
  STEPS,
  THEME_VARIABLES,
  generateTheme,
  textContrast,
  themeOverrides,
  tintBase,
  toneBase,
} from "./generate-theme.ts";
import type { Step, ThemeInputs, ThemeMode } from "./generate-theme.ts";
import { THEME_PRESETS } from "./theme-presets.ts";

const MODES: readonly ThemeMode[] = ["light", "dark"];

const hex = (value: string): Oklch => {
  const parsed = parseHex(value);

  if (parsed === undefined) throw new Error(`not a colour: ${value}`);

  return parsed;
};

const presetInputs = (mode: ThemeMode): readonly [string, ThemeInputs][] =>
  THEME_PRESETS.map((preset) => [preset.name, preset.colors[mode]]);

const EXTREMES: Readonly<Record<ThemeMode, readonly string[]>> = {
  light: ["#ff0000", "#00ff00", "#c8c8c8", "#d9e8ff", "#808080"],
  dark: ["#ff0000", "#0000ff", "#ffffff", "#5a3a20", "#000000"],
};

const TRANSLUCENT_ROLE_STEPS: Readonly<Record<ThemeMode, readonly Step[]>> = {
  light: [10, 15, 20, 30, 40, 50, 80, 90],
  dark: [80, 90, 100, 110, 120, 130, 135, 140],
};

describe("Nyte's own inputs", () => {
  test.each(MODES)("at contrast 30 add nothing to the built-in tokens in %s mode", (mode) => {
    expect(themeOverrides(mode, NYTE_INPUTS[mode])).toEqual({});
    expect(
      themeOverrides(mode, { ...NYTE_INPUTS[mode], base: NYTE_INPUTS[mode].base.toUpperCase() }),
    ).toEqual({});
  });

  test.each(MODES)("generate today's %s ramps, so leaving 30 doesn't jump", (mode) => {
    const theme = generateTheme(mode, NYTE_INPUTS[mode]);

    for (const step of STEPS) {
      expect(difference(theme.opaque[step], hex(platformRamps.gray.opaque[step]))).toBeLessThan(
        0.01,
      );
      expect(
        difference(theme.accentOpaque[step], hex(platformRamps.blue.opaque[step])),
      ).toBeLessThan(0.005);
    }
  });

  test.each(MODES)("override the ramp as soon as contrast leaves 30 in %s mode", (mode) => {
    const overrides = themeOverrides(mode, { ...NYTE_INPUTS[mode], contrast: 31 });

    expect(overrides["--nyte-theme-30"]).toBeDefined();
    expect(overrides["--nyte-accent-80"]).toBeUndefined();
  });
});

describe("rule (a): the engine only writes ramps", () => {
  test("every variable it can write is a ramp step or the focus colour", () => {
    for (const name of THEME_VARIABLES) {
      expect(name).toMatch(/^--nyte-(?:theme|accent)-(?:translucent-)?\d+$|^--nyte-accent-focus$/u);
    }
  });

  test("a custom theme writes nothing else", () => {
    const overrides = themeOverrides("dark", { base: "#151c16", accent: "#e0438f", contrast: 80 });

    expect(Object.keys(overrides).every((name) => THEME_VARIABLES.includes(name))).toBe(true);
  });
});

describe("rule (b): translucent steps are ink over the base", () => {
  const cases = MODES.flatMap((mode) => [
    ...presetInputs(mode).map(([name, inputs]) => [mode, name, inputs] as const),
    ...EXTREMES[mode].map(
      (base) => [mode, base, { base, accent: "#3884d2", contrast: 30 }] as const,
    ),
    [mode, "contrast 0", { ...NYTE_INPUTS[mode], contrast: 0 }] as const,
    [mode, "contrast 100", { ...NYTE_INPUTS[mode], contrast: 100 }] as const,
  ]);

  test.each(cases)("%s %s: dark ink in light mode, light ink in dark", (mode, _name, inputs) => {
    const theme = generateTheme(mode, inputs);

    for (const step of STEPS) {
      const { ink } = theme.translucent[step];

      if (mode === "light") expect(ink.l).toBeLessThanOrEqual(0.2);
      else expect(ink.l).toBeGreaterThanOrEqual(0.95);
    }
  });

  test.each(cases)(
    "%s %s: each step over the base lands on its opaque step",
    (mode, _name, inputs) => {
      const theme = generateTheme(mode, inputs);

      for (const step of STEPS) {
        const { ink, alpha } = theme.translucent[step];

        if (alpha <= 0 || alpha >= 1) continue;
        const landed = composite(ink, alpha, theme.base);

        expect(Math.abs(landed.l - theme.opaque[step].l)).toBeLessThan(0.002);
        expect(difference(landed, theme.opaque[step])).toBeLessThan(0.02);
      }

      for (const step of TRANSLUCENT_ROLE_STEPS[mode]) {
        const { alpha } = theme.translucent[step];

        expect(alpha).toBeGreaterThan(0);
        expect(alpha).toBeLessThan(1);
      }
    },
  );
});

describe("rule (c): the base stays faint and on its mode's side", () => {
  test.each(MODES)("no %s preset is toned down", (mode) => {
    for (const [, inputs] of presetInputs(mode)) {
      expect(toneBase(mode, inputs.base).adjusted).toEqual([]);
    }
  });

  test("chroma is capped and reported", () => {
    const { base, adjusted } = toneBase("light", "#ff0000");

    expect(base.c).toBeLessThanOrEqual(BASE_LIMITS.chroma + 1e-9);
    expect(adjusted).toContain("chroma");
  });

  test("a light base for dark mode is kept dark, and the other way round", () => {
    const dark = toneBase("dark", "#ffffff");
    const light = toneBase("light", "#000000");

    expect(dark.base.l).toBeLessThanOrEqual(BASE_LIMITS.darkMax + 1e-9);
    expect(dark.adjusted).toEqual(["lightness"]);
    expect(light.base.l).toBeGreaterThanOrEqual(BASE_LIMITS.lightMin - 1e-9);
    expect(light.adjusted).toEqual(["lightness"]);
  });

  test.each(MODES)("every %s extreme draws within the limits", (mode) => {
    for (const base of EXTREMES[mode]) {
      const theme = generateTheme(mode, { base, accent: "#3884d2", contrast: 30 });

      expect(theme.base.c).toBeLessThanOrEqual(BASE_LIMITS.chroma + 1e-6);
      if (mode === "dark") expect(theme.base.l).toBeLessThanOrEqual(BASE_LIMITS.darkMax + 1e-6);
      else expect(theme.base.l).toBeGreaterThanOrEqual(BASE_LIMITS.lightMin - 1e-6);
    }
  });
});

describe("rule (d): contrast moves text lightness and ink alpha only", () => {
  test.each(MODES)("in %s mode the base and the ink hold still as contrast moves", (mode) => {
    const at = (contrast: number) =>
      generateTheme(mode, {
        base: THEME_PRESETS[3].colors[mode].base,
        accent: "#c6613f",
        contrast,
      });
    const low = at(0);
    const high = at(100);

    expect(high.base).toEqual(low.base);
    expect(high.accentOpaque).toEqual(low.accentOpaque);

    for (const step of STEPS) {
      expect(high.translucent[step].ink).toEqual(low.translucent[step].ink);
    }

    expect(high.translucent[mode === "light" ? 30 : 120].alpha).toBeGreaterThan(
      low.translucent[mode === "light" ? 30 : 120].alpha,
    );
    expect(textContrast(high).secondary).toBeGreaterThan(textContrast(low).secondary);
  });
});

describe("text levels", () => {
  const TARGETS = { primary: 12, secondary: 7, tertiary: 4.5, quaternary: 3 } as const;

  test.each(MODES)("meet their targets for every %s preset at contrast 30", (mode) => {
    for (const [, inputs] of presetInputs(mode)) {
      const ratios = textContrast(generateTheme(mode, inputs));

      expect(ratios.primary).toBeGreaterThanOrEqual(TARGETS.primary);
      expect(ratios.secondary).toBeGreaterThanOrEqual(TARGETS.secondary);
      expect(ratios.tertiary).toBeGreaterThanOrEqual(TARGETS.tertiary);
      expect(ratios.quaternary).toBeGreaterThanOrEqual(TARGETS.quaternary);
    }
  });

  test.each(MODES)("keep primary and secondary at 4.5:1 on any %s base and contrast", (mode) => {
    for (const base of [...EXTREMES[mode], NYTE_INPUTS[mode].base]) {
      for (const contrast of [0, 15, 30, 60, 100]) {
        const ratios = textContrast(generateTheme(mode, { base, accent: "#3884d2", contrast }));

        expect(ratios.primary).toBeGreaterThanOrEqual(4.5);
        expect(ratios.secondary).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("accent", () => {
  test.each(["#e2a400", "#8e8b86", "#ffffff", "#f2711c"])(
    "%s keeps a white label legible on its fill",
    (accent) => {
      const fill = generateTheme("light", { ...NYTE_INPUTS.light, accent }).accentOpaque[80];

      expect(contrastRatio(fill, { l: 1, c: 0, h: 0 })).toBeGreaterThanOrEqual(
        ON_ACCENT_CONTRAST - 0.01,
      );
    },
  );

  test("takes the accent's hue across the ramp", () => {
    const theme = generateTheme("dark", { ...NYTE_INPUTS.dark, accent: "#179c5a" });

    expect(Math.abs(theme.accentOpaque[80].h - hex("#179c5a").h)).toBeLessThan(1);
    expect(Math.abs(theme.accentOpaque[40].h - hex("#179c5a").h)).toBeLessThan(1);
  });

  test.each(MODES)("rings focus at 3:1 against the %s base", (mode) => {
    for (const accent of ["#e2a400", "#1d1622", "#3884d2", "#ffffff"]) {
      for (const base of EXTREMES[mode]) {
        const theme = generateTheme(mode, { base, accent, contrast: 30 });

        expect(contrastRatio(theme.focus, theme.base)).toBeGreaterThanOrEqual(
          FOCUS_CONTRAST - 0.01,
        );
      }
    }
  });

  test("only the accent ramp changes when only the accent does", () => {
    const overrides = themeOverrides("light", { ...NYTE_INPUTS.light, accent: "#9547b8" });

    expect(overrides["--nyte-accent-80"]).toBe("#9547b8");
    expect(overrides["--nyte-theme-80"]).toBeUndefined();
    expect(overrides["--nyte-accent-focus"]).toBeDefined();
  });
});

describe("tintBase", () => {
  test.each(MODES)("takes the hue at full strength on the %s base", (mode) => {
    const base = NYTE_INPUTS[mode].base;
    const tinted = hex(tintBase(base, { hue: 250, strength: 100 }));

    expect(Math.abs(tinted.h - 250)).toBeLessThan(4);
    expect(tinted.c).toBeGreaterThan(BASE_LIMITS.chroma * 0.8);
    expect(tinted.c).toBeLessThanOrEqual(BASE_LIMITS.chroma + 0.002);
    expect(tinted.l).toBeLessThanOrEqual(hex(base).l);
    expect(hex(base).l - tinted.l).toBeLessThan(0.07);
  });

  test("grows with strength", () => {
    const chroma = (strength: number): number => hex(tintBase("#ffffff", { hue: 140, strength })).c;

    expect(chroma(20)).toBeLessThan(chroma(60));
    expect(chroma(60)).toBeLessThan(chroma(100));
  });
});
