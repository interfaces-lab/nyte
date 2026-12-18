import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Slider } from "@nyte-ai/ui/slider";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { appearance, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tabs } from "@nyte-ai/ui/tabs";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import type { ShellFontCatalog } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { usePersisted } from "../lib/persisted.ts";
import { subscribeSystemTransparency, systemReducesTransparency } from "../theme/appearance.ts";
import {
  preferences,
  resolveInputs,
  systemAccent,
  useAppearance,
} from "../theme/appearance-store.ts";
import type { ModeTheme } from "../theme/appearance-store.ts";
import { normalizeHex } from "../theme/color.ts";
import {
  codeFontFamily,
  localFontFamily,
  localFontSelection,
  uiFontFamily,
} from "../theme/fonts.ts";
import type { CodeFont, UiFont } from "../theme/fonts.ts";
import {
  DEFAULT_CONTRAST,
  generateTheme,
  NYTE_INPUTS,
  themeSwatches,
  toneBase,
} from "../theme/generate-theme.ts";
import type { BaseAdjustment, ThemeMode, ThemeSwatches } from "../theme/generate-theme.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { ACCENT_COLORS, THEME_PRESETS } from "../theme/theme-presets.ts";
import type { ThemePresetId } from "../theme/theme-presets.ts";
import { FontFamilySelect, fontSelectGroups } from "./font-family-select.tsx";
import type { FontOption } from "./font-family-select.tsx";
import { TypographyPreview } from "./previews/typography.tsx";
import {
  NumberRow,
  SelectRow,
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
  SwitchRow,
} from "./rows.tsx";

const UI_FONT_OPTIONS = [
  { value: "inter", label: "Inter", fontFamily: uiFontFamily("inter") },
  { value: "system", label: "System UI", fontFamily: uiFontFamily("system") },
] as const satisfies readonly FontOption<UiFont>[];

const CODE_FONT_OPTIONS = [
  { value: "system", label: "System Mono", fontFamily: codeFontFamily("system") },
  {
    value: "jetbrains-mono",
    label: "JetBrains Mono",
    fontFamily: codeFontFamily("jetbrains-mono"),
  },
] as const satisfies readonly FontOption<CodeFont>[];

const MODES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const satisfies readonly { readonly value: ThemeMode; readonly label: string }[];

interface EyeDropperLike {
  open(): Promise<{ readonly sRGBHex: string }>;
}

declare global {
  interface Window {
    EyeDropper?: new () => EyeDropperLike;
  }
}

function useModeTheme(mode: ThemeMode): {
  readonly theme: ModeTheme;
  readonly system: string | null;
  readonly change: (next: Partial<ModeTheme>) => void;
} {
  const palette = usePersisted(preferences.palette);
  const system = usePersisted(systemAccent);

  return {
    theme: palette[mode],
    system,
    change: (next) => {
      const kept = preferences.palette.get();

      preferences.palette.set({ ...kept, [mode]: { ...kept[mode], preset: "custom", ...next } });
    },
  };
}

const presetSwatches = new Map<string, ThemeSwatches>();

function swatchesFor(mode: ThemeMode, theme: ModeTheme, system: string | null): ThemeSwatches {
  const inputs = resolveInputs(theme, system);

  if (theme.preset === "custom") return themeSwatches(generateTheme(mode, inputs));
  const key = `${mode} ${theme.preset} ${inputs.accent}`;
  const kept = presetSwatches.get(key) ?? themeSwatches(generateTheme(mode, inputs));

  presetSwatches.set(key, kept);

  return kept;
}

function PresetTile({
  mode,
  value,
  name,
  swatches,
  checked,
  onSelect,
}: {
  readonly mode: ThemeMode;
  readonly value: ThemePresetId | "custom";
  readonly name: string;
  readonly swatches: ThemeSwatches | null;
  readonly checked: boolean;
  readonly onSelect: () => void;
}): ReactElement {
  return (
    <label {...props(styles.tile)}>
      <input
        type="radio"
        name={`theme-preset-${mode}`}
        value={value}
        checked={checked}
        onChange={onSelect}
        {...props(srOnly)}
      />
      {swatches === null ? (
        <span aria-hidden="true" {...props(hairline.ringAfter, styles.thumb, styles.emptyThumb)}>
          <Icon name="plus" size="sm" />
        </span>
      ) : (
        <span
          aria-hidden="true"
          {...props(
            checked && intent.primary,
            hairline.ringAfter,
            styles.thumb,
            styles.paint(swatches.chrome),
            checked && styles.thumbOn,
          )}
        >
          <span {...props(styles.thumbSidebar)}>
            <span {...props(styles.bar, styles.barWide, styles.paint(swatches.fill))} />
            <span {...props(styles.bar, styles.barShort, styles.paint(swatches.fillMuted))} />
            <span {...props(styles.bar, styles.barMid, styles.paint(swatches.fillMuted))} />
          </span>
          <span {...props(styles.thumbPanel, styles.paint(swatches.base))}>
            <span {...props(styles.bar, styles.barLong, styles.paint(swatches.text))} />
            <span {...props(styles.bar, styles.barMid, styles.paint(swatches.textMuted))} />
            <span {...props(styles.pill, styles.paint(swatches.accent))} />
          </span>
        </span>
      )}
      <span {...props(text.sm, styles.tileName, checked && styles.tileNameOn)}>{name}</span>
    </label>
  );
}

function PresetRow({ mode }: { readonly mode: ThemeMode }): ReactElement {
  const { theme, system } = useModeTheme(mode);

  const keep = (next: ModeTheme): void =>
    preferences.palette.set({ ...preferences.palette.get(), [mode]: next });

  return (
    <div role="radiogroup" aria-label="Theme" {...props(settingsPatterns.rowRule, styles.presets)}>
      {THEME_PRESETS.map((preset) => {
        const inputs: ModeTheme = {
          preset: preset.id,
          ...preset.colors[mode],
          contrast: DEFAULT_CONTRAST,
        };

        return (
          <PresetTile
            key={preset.id}
            mode={mode}
            value={preset.id}
            name={preset.name}
            swatches={swatchesFor(mode, inputs, system)}
            checked={theme.preset === preset.id}
            onSelect={() => keep(inputs)}
          />
        );
      })}
      <PresetTile
        mode={mode}
        value="custom"
        name="Custom"
        swatches={theme.preset === "custom" ? swatchesFor(mode, theme, system) : null}
        checked={theme.preset === "custom"}
        onSelect={() => keep({ ...theme, preset: "custom" })}
      />
    </div>
  );
}

function ColorWell({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (hex: string) => void;
}): ReactElement {
  return (
    <label {...props(styles.well)}>
      <input
        type="color"
        aria-label={label}
        value={value}
        onChange={(event) => {
          const hex = normalizeHex(event.currentTarget.value);

          if (hex !== undefined) onChange(hex);
        }}
        {...props(srOnly)}
      />
      <span
        aria-hidden="true"
        {...props(hairline.ringAfter, styles.wellSwatch, styles.paint(value))}
      />
    </label>
  );
}

function HexField({
  label,
  value,
  onCommit,
}: {
  readonly label: string;
  readonly value: string;
  readonly onCommit: (hex: string) => void;
}): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);

  const commit = (): void => {
    const hex = draft === null ? undefined : normalizeHex(draft);

    if (hex !== undefined) onCommit(hex);
    setDraft(null);
  };

  return (
    <Input
      size="sm"
      aria-label={label}
      spellCheck={false}
      autoComplete="off"
      value={draft ?? value.toUpperCase()}
      xstyle={styles.hex}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        if (event.key === "Escape") setDraft(null);
      }}
    />
  );
}

function baseDescription(mode: ThemeMode, adjusted: readonly BaseAdjustment[]): string {
  const chroma = adjusted.includes("chroma");
  const lightness = adjusted.includes("lightness");

  if (chroma && lightness) return `Toned down and kept ${mode} so the window stays glass`;
  if (chroma) return "Toned down so the window stays glass";
  if (lightness) return `Kept ${mode} in ${mode} mode so the window stays glass`;

  return "The color behind everything. Kept faint so the window stays glass";
}

function BaseRow({ mode }: { readonly mode: ThemeMode }): ReactElement {
  const { theme, change } = useModeTheme(mode);
  const { adjusted } = toneBase(mode, theme.base);
  const EyeDropper = window.EyeDropper;

  return (
    <SettingsRow title="Base" description={baseDescription(mode, adjusted)} controlWidth="wide">
      <span {...props(styles.controls)}>
        <ColorWell label="Base color" value={theme.base} onChange={(base) => change({ base })} />
        <HexField label="Base color hex" value={theme.base} onCommit={(base) => change({ base })} />
        {EyeDropper !== undefined && (
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            icon="eyedropper"
            aria-label="Pick Base Color From Screen"
            onClick={() => {
              void new EyeDropper()
                .open()
                .then(({ sRGBHex }) => {
                  const base = normalizeHex(sRGBHex);

                  if (base !== undefined) change({ base });
                })
                .catch(() => undefined);
            }}
          />
        )}
      </span>
    </SettingsRow>
  );
}

function AccentDot({
  mode,
  value,
  label,
  color,
  checked,
  onSelect,
}: {
  readonly mode: ThemeMode;
  readonly value: string;
  readonly label: string;
  readonly color: string;
  readonly checked: boolean;
  readonly onSelect: () => void;
}): ReactElement {
  return (
    <label {...props(styles.dotTarget)}>
      <input
        type="radio"
        name={`accent-${mode}`}
        value={value}
        aria-label={label}
        checked={checked}
        onChange={onSelect}
        {...props(srOnly)}
      />
      <span
        aria-hidden="true"
        {...props(hairline.ringAfter, styles.dot, styles.paint(color), checked && styles.dotOn)}
      />
    </label>
  );
}

function AccentRow({ mode }: { readonly mode: ThemeMode }): ReactElement {
  const { theme, system, change } = useModeTheme(mode);
  const listed = ACCENT_COLORS.some((accent) => accent.color === theme.accent);
  const custom = theme.accent !== "system" && !listed;

  return (
    <SettingsRow
      title="Accent"
      description={
        theme.accent === "system"
          ? "Follows the Mac’s accent color. Focus, selection, links and primary buttons"
          : "Focus, selection, links and primary buttons"
      }
      controlWidth="wide"
    >
      <span role="radiogroup" aria-label="Accent" {...props(styles.dots)}>
        <AccentDot
          mode={mode}
          value="system"
          label="System"
          color={system ?? NYTE_INPUTS[mode].accent}
          checked={theme.accent === "system"}
          onSelect={() => change({ accent: "system" })}
        />
        {ACCENT_COLORS.map((accent) => (
          <AccentDot
            key={accent.name}
            mode={mode}
            value={accent.color}
            label={accent.name}
            color={accent.color}
            checked={theme.accent === accent.color}
            onSelect={() => change({ accent: accent.color })}
          />
        ))}
        <label {...props(styles.dotTarget)}>
          <input
            type="color"
            aria-label="Custom accent color"
            value={custom ? theme.accent : NYTE_INPUTS[mode].accent}
            onChange={(event) => {
              const accent = normalizeHex(event.currentTarget.value);

              if (accent !== undefined) change({ accent });
            }}
            {...props(srOnly)}
          />
          {custom ? (
            <span
              aria-hidden="true"
              {...props(hairline.ringAfter, styles.dot, styles.paint(theme.accent), styles.dotOn)}
            />
          ) : (
            <span aria-hidden="true" {...props(hairline.ringAfter, styles.dot, styles.dotEmpty)}>
              <Icon name="plus" size="2xs" />
            </span>
          )}
        </label>
      </span>
    </SettingsRow>
  );
}

function ContrastRow({ mode }: { readonly mode: ThemeMode }): ReactElement {
  const { theme, change } = useModeTheme(mode);

  return (
    <SettingsRow
      title="Contrast"
      description="Spreads text, lines and surfaces further apart"
      controlWidth="wide"
    >
      <span {...props(styles.controls)}>
        <Slider.Root
          min={0}
          max={100}
          value={theme.contrast}
          xstyle={styles.slider}
          onValueChange={(contrast) => change({ contrast })}
        >
          <Slider.Control>
            <Slider.Track>
              <Slider.Thumb aria-label="Contrast" />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <span aria-hidden="true" {...props(text.base, styles.contrastValue)}>
          {theme.contrast}
        </span>
      </span>
    </SettingsRow>
  );
}

function ReduceTransparencyRow(): ReactElement {
  const reduced = usePersisted(preferences.reduceTransparency);

  const system = useSyncExternalStore(
    subscribeSystemTransparency,
    systemReducesTransparency,
    systemReducesTransparency,
  );

  return (
    <SettingsSwitchRow
      title="Reduce transparency"
      description={
        system
          ? "Turned on in your system settings"
          : "Use solid backgrounds in place of the window’s glass"
      }
      checked={reduced || system}
      disabled={system}
      onCheckedChange={(next) => preferences.reduceTransparency.set(next)}
    />
  );
}

function ThemeSection(): ReactElement {
  const shown = useAppearance();
  const [mode, setMode] = useState<ThemeMode>(shown.dark ? "dark" : "light");

  return (
    <Tabs.Root
      variant="segmented"
      value={mode}
      xstyle={settingsPatterns.section}
      onValueChange={(next) => {
        const picked = MODES.find((candidate) => candidate.value === next);

        if (picked !== undefined) setMode(picked.value);
      }}
    >
      <div {...props(settingsPatterns.sectionHeader, styles.header)}>
        <span {...props(styles.headerCopy)}>
          <h2 {...props(settingsPatterns.sectionTitle)}>Theme</h2>
          <p {...props(settingsPatterns.sectionDescription)}>
            Light and dark each keep their own base, accent and contrast.
          </p>
        </span>
        <Tabs.List aria-label="Mode">
          {MODES.map((option) => (
            <Tabs.Tab key={option.value} value={option.value}>
              {option.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </div>
      {MODES.map((option) => (
        <Tabs.Panel key={option.value} value={option.value} xstyle={settingsPatterns.group}>
          <PresetRow mode={option.value} />
          <BaseRow mode={option.value} />
          <AccentRow mode={option.value} />
          <ContrastRow mode={option.value} />
          <ReduceTransparencyRow />
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

function FontFamilyRows(): ReactElement {
  const uiFont = usePersisted(preferences.uiFont);
  const codeFont = usePersisted(preferences.codeFont);
  const [fonts, setFonts] = useState<ShellFontCatalog>();

  useMountEffect(() => {
    void getShellBridge().listFonts().then(setFonts);
  });

  const uiFontGroups = fontSelectGroups(
    UI_FONT_OPTIONS,
    fonts?.sans ?? [],
    localFontFamily(uiFont),
    localFontSelection,
    uiFontFamily,
    "All Fonts",
  );

  const codeFontGroups = fontSelectGroups(
    CODE_FONT_OPTIONS,
    fonts?.monospace ?? [],
    localFontFamily(codeFont),
    localFontSelection,
    codeFontFamily,
    "Monospace",
  );

  return (
    <>
      <SettingsRow
        title="UI font family"
        description="Text in menus, chat, and labels"
        controlWidth="wide"
      >
        <FontFamilySelect<UiFont>
          label="UI font family"
          value={uiFont}
          groups={uiFontGroups}
          loading={fonts === undefined}
          onValueChange={(next) => preferences.uiFont.set(next)}
        />
      </SettingsRow>
      <SettingsRow
        title="Code font family"
        description="Code in chat, editors, diffs, and the terminal"
        controlWidth="wide"
      >
        <FontFamilySelect<CodeFont>
          label="Code font family"
          value={codeFont}
          groups={codeFontGroups}
          loading={fonts === undefined}
          onValueChange={(next) => preferences.codeFont.set(next)}
        />
      </SettingsRow>
    </>
  );
}

function FontSmoothingRow(): ReactElement | null {
  const smoothing = usePersisted(preferences.fontSmoothing);

  if (getShellBridge().platform !== "darwin") return null;

  return (
    <SettingsSwitchRow
      title="Font smoothing"
      description="Grayscale anti-aliasing. Text renders thinner and lighter"
      checked={smoothing === "antialiased"}
      onCheckedChange={(antialiased) =>
        preferences.fontSmoothing.set(antialiased ? "antialiased" : "auto")
      }
    />
  );
}

export function AppearanceSettings(): ReactElement {
  return (
    <>
      <SettingsSection>
        <SelectRow
          setting={preferences.theme}
          title="Color scheme"
          description="Follow the system, or always use light or dark"
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
        <SwitchRow
          setting={preferences.pointerCursors}
          title="Use pointer cursors"
          description="Show a hand cursor over buttons, rows, and links"
        />
      </SettingsSection>
      <ThemeSection />
      <SettingsSection
        title="Typography"
        preview={<TypographyPreview />}
        note="Fonts installed on this Mac appear in both font lists."
      >
        <NumberRow
          setting={preferences.uiFontSize}
          title="UI font size"
          description="Text in menus, chat, and labels, in pixels"
          min={12}
          max={16}
        />
        <NumberRow
          setting={preferences.codeFontSize}
          title="Code font size"
          description="Code in chat, editors, diffs, and the terminal, in pixels"
          min={11}
          max={15}
        />
        <FontFamilyRows />
        <FontSmoothingRow />
      </SettingsSection>
    </>
  );
}

const TILE_MIN_WIDTH = 72;

const styles = create({
  header: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: space.s4,
  },
  headerCopy: { display: "flex", flexDirection: "column", gap: space.s1, minWidth: 0 },
  presets: {
    display: "grid",
    gridTemplateColumns: `repeat(auto-fill, minmax(${String(TILE_MIN_WIDTH)}px, 1fr))`,
    gap: space.s3,
    padding: space.s4,
  },
  tile: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    borderRadius: radius.card,
    outlineStyle: { default: "none", ":has(:focus-visible)": "solid" },
    outlineWidth: 2,
    outlineColor: appearance.focusRing,
    outlineOffset: 4,
    cursor: appearance.cursorInteractive,
  },
  thumb: {
    position: "relative",
    display: "flex",
    alignSelf: "stretch",
    height: 64,
    overflow: "clip",
    borderRadius: radius.card,
    outlineStyle: { default: "none", [media.hover]: { ":hover": "solid" } },
    outlineWidth: 2,
    outlineColor: role.strokeTertiary,
    outlineOffset: 2,
  },
  thumbOn: {
    outlineStyle: "solid",
    outlineColor: role.bgInteractiveStrong,
  },
  emptyThumb: {
    alignItems: "center",
    justifyContent: "center",
    color: role.contentTertiary,
  },
  thumbSidebar: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    width: "30%",
    flexShrink: 0,
    paddingBlock: space.s2_5,
    paddingInline: space.s1_5,
  },
  thumbPanel: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "flex-end",
    gap: space.s1,
    flex: 1,
    minWidth: 0,
    marginBlock: space.s1,
    marginInlineEnd: space.s1,
    padding: space.s2,
    borderRadius: radius.indicator,
  },
  bar: { display: "block", height: space.s1, borderRadius: radius.pill },
  barWide: { width: "100%" },
  barShort: { width: "70%" },
  barMid: { width: "60%" },
  barLong: { width: "90%" },
  pill: {
    display: "block",
    alignSelf: "flex-end",
    width: "40%",
    height: space.s2,
    borderRadius: radius.indicator,
  },
  paint: (color: string) => ({ backgroundColor: color }),
  tileName: {
    maxWidth: "100%",
    overflow: "hidden",
    color: role.contentSecondary,
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  tileNameOn: { color: role.contentPrimary },
  controls: { display: "inline-flex", alignItems: "center", gap: space.s2 },
  well: {
    display: "inline-flex",
    borderRadius: radius.indicator,
    outlineStyle: { default: "none", ":has(:focus-visible)": "solid" },
    outlineWidth: 2,
    outlineColor: appearance.focusRing,
    outlineOffset: 2,
    cursor: appearance.cursorInteractive,
  },
  wellSwatch: {
    position: "relative",
    display: "block",
    width: glyph.lg,
    height: glyph.lg,
    borderRadius: radius.indicator,
  },
  hex: { width: 88, fontFamily: type.fontMono },
  dots: { display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: space.s2 },
  dotTarget: {
    display: "inline-flex",
    borderRadius: radius.pill,
    outlineStyle: { default: "none", ":has(:focus-visible)": "solid" },
    outlineWidth: 2,
    outlineColor: appearance.focusRing,
    outlineOffset: 3,
    cursor: appearance.cursorInteractive,
  },
  dot: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: glyph.md,
    height: glyph.md,
    borderRadius: radius.pill,
    outlineStyle: "none",
    outlineWidth: 2,
    outlineColor: role.contentSecondary,
    outlineOffset: 2,
  },
  dotOn: { outlineStyle: "solid" },
  dotEmpty: { color: role.contentTertiary },
  slider: { width: 160, minWidth: 0, flex: "0 1 auto" },
  contrastValue: {
    minWidth: space.s6,
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
    textAlign: "end",
  },
});
