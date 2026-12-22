import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@nyte-ai/ui/number-field";
import { Slider } from "@nyte-ai/ui/slider";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { glyph, media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { appearance, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tabs } from "@nyte-ai/ui/tabs";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { toast } from "@nyte-ai/ui/toast";
import type { ShellDockIcon, ShellFontCatalog, ShellTheme } from "../../shared/bridge-contract.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { usePersisted } from "../lib/persisted.ts";
import { useShellValue } from "../lib/shell-value.ts";
import { useMutation } from "../lib/use-mutation.ts";
import type { Persisted } from "../lib/persisted.ts";
import { subscribeSystemTransparency, systemReducesTransparency } from "../theme/appearance.ts";
import {
  preferences,
  resolveInputs,
  systemAccent,
  useAppearance,
} from "../theme/appearance-store.ts";
import type { ModeTheme, Palette } from "../theme/appearance-store.ts";
import { formatHex, normalizeHex, toGamut } from "../theme/color.ts";
import {
  codeFontFamily,
  localFontFamily,
  localFontSelection,
  uiFontFamily,
} from "../theme/fonts.ts";
import type { CodeFont, UiFont } from "../theme/fonts.ts";
import { generateTheme, NYTE_INPUTS, themeSwatches, toneBase } from "../theme/generate-theme.ts";
import type { BaseAdjustment, ThemeMode, ThemeSwatches, Tint } from "../theme/generate-theme.ts";
import { settings } from "../theme/schema.stylex.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { ACCENT_COLORS, THEME_PRESETS } from "../theme/theme-presets.ts";
import type { ThemePresetId } from "../theme/theme-presets.ts";
import { CodeThemeRow } from "./code-theme.tsx";
import { FontFamilySelect, fontSelectGroups } from "./font-family-select.tsx";
import type { FontOption } from "./font-family-select.tsx";
import { OptionSelect, SettingsRow, SettingsSection, SwitchRow } from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";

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

const SCHEMES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const satisfies readonly { readonly value: ShellTheme; readonly label: string }[];

const DOCK_ICONS = [
  { value: "system", label: "System" },
  { value: "day", label: "Day" },
  { value: "night", label: "Night" },
] as const satisfies readonly { readonly value: ShellDockIcon; readonly label: string }[];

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

function swatchesFor(
  mode: ThemeMode,
  theme: ModeTheme,
  system: string | null,
  tint: Tint,
): ThemeSwatches {
  const inputs = resolveInputs(theme, system, tint);

  if (theme.preset === "custom" || tint.strength > 0) {
    return themeSwatches(generateTheme(mode, inputs));
  }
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

export function presetPalette(preset: (typeof THEME_PRESETS)[number]): Palette {
  return {
    light: { preset: preset.id, ...preset.colors.light },
    dark: { preset: preset.id, ...preset.colors.dark },
  };
}

function PresetRow({ shown }: { readonly shown: ThemeMode }): ReactElement {
  const palette = usePersisted(preferences.palette);
  const system = usePersisted(systemAccent);
  const tint = usePersisted(preferences.tint);
  const theme = palette[shown];

  return (
    <div role="radiogroup" aria-label="Theme" {...props(settingsPatterns.rowRule, styles.presets)}>
      {THEME_PRESETS.map((preset) => (
        <PresetTile
          key={preset.id}
          mode={shown}
          value={preset.id}
          name={preset.name}
          swatches={swatchesFor(
            shown,
            { preset: preset.id, ...preset.colors[shown] },
            system,
            tint,
          )}
          checked={theme.preset === preset.id}
          onSelect={() => preferences.palette.set(presetPalette(preset))}
        />
      ))}
      <PresetTile
        mode={shown}
        value="custom"
        name="Custom"
        swatches={theme.preset === "custom" ? swatchesFor(shown, theme, system, tint) : null}
        checked={theme.preset === "custom"}
        onSelect={() =>
          preferences.palette.set({
            light: { ...palette.light, preset: "custom" },
            dark: { ...palette.dark, preset: "custom" },
          })
        }
      />
    </div>
  );
}

function changeBoth(next: Partial<Pick<ModeTheme, "accent" | "contrast">>): void {
  const kept = preferences.palette.get();

  preferences.palette.set({ light: { ...kept.light, ...next }, dark: { ...kept.dark, ...next } });
}

function SharedAccentRow({ shown }: { readonly shown: ThemeMode }): ReactElement {
  const palette = usePersisted(preferences.palette);

  return (
    <SettingsRow title="Accent" controlWidth="wide">
      <span role="radiogroup" aria-label="Accent" {...props(styles.dots)}>
        {ACCENT_COLORS.map((accent) => (
          <AccentDot
            key={accent.name}
            mode="both"
            value={accent.color}
            label={accent.name}
            color={accent.color}
            checked={palette[shown].accent === accent.color}
            onSelect={() => changeBoth({ accent: accent.color })}
          />
        ))}
      </span>
    </SettingsRow>
  );
}

function RowSlider({
  label,
  value,
  valueText,
  max = 100,
  disabled = false,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly valueText: string;
  readonly max?: number;
  readonly disabled?: boolean;
  readonly onChange: (value: number) => void;
}): ReactElement {
  return (
    <Slider.Root
      min={0}
      max={max}
      value={value}
      disabled={disabled}
      xstyle={styles.slider}
      onValueChange={onChange}
    >
      <Slider.Control>
        <Slider.Track>
          <Slider.Thumb aria-label={label} aria-valuetext={valueText} />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}

function SharedContrastRow({ shown }: { readonly shown: ThemeMode }): ReactElement {
  const palette = usePersisted(preferences.palette);

  return (
    <SettingsRow title="Contrast" controlWidth="wide">
      <RowSlider
        label="Contrast"
        value={palette[shown].contrast}
        valueText={String(palette[shown].contrast)}
        onChange={(contrast) => changeBoth({ contrast })}
      />
    </SettingsRow>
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
  readonly mode: ThemeMode | "both";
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
      description={theme.accent === "system" ? "Follows the Mac’s accent color" : undefined}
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
    <SettingsRow title="Contrast" controlWidth="wide">
      <RowSlider
        label="Contrast"
        value={theme.contrast}
        valueText={String(theme.contrast)}
        onChange={(contrast) => change({ contrast })}
      />
    </SettingsRow>
  );
}

function ModeRow(): ReactElement {
  const theme = usePersisted(preferences.theme);

  return (
    <SettingsRow title="Mode" description="Follows macOS unless you pick one">
      <ToggleGroup
        aria-label="Mode"
        value={[theme]}
        onValueChange={(values) => {
          const picked = SCHEMES.find((scheme) => scheme.value === values.at(-1));

          if (picked !== undefined) preferences.theme.set(picked.value);
        }}
      >
        {SCHEMES.map((scheme) => (
          <Toggle key={scheme.value} value={scheme.value} size="sm">
            {scheme.label}
          </Toggle>
        ))}
      </ToggleGroup>
    </SettingsRow>
  );
}

function CustomTheme({ shown }: { readonly shown: ThemeMode }): ReactElement {
  const [mode, setMode] = useState<ThemeMode>(shown);

  return (
    <Tabs.Root
      variant="segmented"
      value={mode}
      xstyle={[settingsPatterns.rowRule, styles.custom]}
      onValueChange={(next) => {
        const picked = MODES.find((candidate) => candidate.value === next);

        if (picked !== undefined) setMode(picked.value);
      }}
    >
      <Tabs.List aria-label="Custom theme mode" xstyle={styles.customTabs}>
        {MODES.map((option) => (
          <Tabs.Tab key={option.value} value={option.value}>
            {option.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {MODES.map((option) => (
        <Tabs.Panel key={option.value} value={option.value} xstyle={styles.customPanel}>
          <BaseRow mode={option.value} />
          <AccentRow mode={option.value} />
          <ContrastRow mode={option.value} />
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

function AdvancedTheme(): ReactElement {
  const tint = usePersisted(preferences.tint);
  const glass = usePersisted(preferences.glass);
  const reduced = useSyncExternalStore(
    subscribeSystemTransparency,
    systemReducesTransparency,
    systemReducesTransparency,
  );
  const [open, setOpen] = useState(tint.strength > 0 || glass < 100);

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} xstyle={settingsPatterns.rowRule}>
      <Collapsible.Trigger xstyle={styles.advancedTrigger}>
        <Collapsible.Chevron size="xs" />
        Advanced
      </Collapsible.Trigger>
      <Collapsible.Panel xstyle={[settingsPatterns.rowRule, styles.advancedPanel]}>
        <SettingsRow title="Hue" controlWidth="wide">
          <span {...props(styles.controls)}>
            <span
              aria-hidden="true"
              {...props(
                hairline.ringAfter,
                styles.hueSwatch,
                styles.paint(formatHex(toGamut({ l: 0.66, c: 0.14, h: tint.hue }))),
              )}
            />
            <RowSlider
              label="Hue"
              max={359}
              value={tint.hue}
              valueText={`${String(tint.hue)} degrees`}
              onChange={(hue) => preferences.tint.set({ ...tint, hue })}
            />
          </span>
        </SettingsRow>
        <SettingsRow
          title="Tint"
          description="How far the background moves toward the hue"
          controlWidth="wide"
        >
          <RowSlider
            label="Tint"
            value={tint.strength}
            valueText={tint.strength === 0 ? "Off" : `${String(tint.strength)} percent`}
            onChange={(strength) => preferences.tint.set({ ...tint, strength })}
          />
        </SettingsRow>
        {getShellBridge().platform === "darwin" && (
          <SettingsRow
            title="Transparency"
            description={reduced ? "Off while Reduce Transparency is on in macOS" : undefined}
            controlWidth="wide"
          >
            <RowSlider
              label="Transparency"
              value={reduced ? 0 : glass}
              valueText={reduced ? "Off" : `${String(glass)} percent`}
              disabled={reduced}
              onChange={(next) => preferences.glass.set(next)}
            />
          </SettingsRow>
        )}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function ThemeSection(): ReactElement {
  const shown: ThemeMode = useAppearance().dark ? "dark" : "light";
  const palette = usePersisted(preferences.palette);
  const custom = palette[shown].preset === "custom";

  return (
    <SettingsSection title="Theme" description="Each theme has a light and a dark version">
      <PresetRow shown={shown} />
      {custom ? (
        <CustomTheme key={shown} shown={shown} />
      ) : (
        <>
          <SharedAccentRow shown={shown} />
          <SharedContrastRow shown={shown} />
        </>
      )}
      <AdvancedTheme />
    </SettingsSection>
  );
}

function FontSize({
  label,
  setting,
  min,
  max,
}: {
  readonly label: string;
  readonly setting: Persisted<number>;
  readonly min: number;
  readonly max: number;
}): ReactElement {
  const value = usePersisted(setting);

  return (
    <NumberField
      key={value}
      defaultValue={value}
      min={min}
      max={max}
      onValueCommitted={(next) => {
        if (next !== null) setting.set(next);
      }}
    >
      <NumberFieldGroup xstyle={styles.size}>
        <NumberFieldDecrement />
        <NumberFieldInput aria-label={label} />
        <NumberFieldIncrement />
      </NumberFieldGroup>
    </NumberField>
  );
}

function FontRows(): ReactElement {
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
      <SettingsRow title="Interface font" controlWidth="wide">
        <span {...props(styles.controls)}>
          <FontFamilySelect<UiFont>
            label="Interface font"
            value={uiFont}
            groups={uiFontGroups}
            loading={fonts === undefined}
            onValueChange={(next) => preferences.uiFont.set(next)}
          />
          <FontSize
            label="Interface font size"
            setting={preferences.uiFontSize}
            min={12}
            max={16}
          />
        </span>
      </SettingsRow>
      <SettingsRow
        title="Code font"
        description="Chat, editor, diffs and the terminal"
        controlWidth="wide"
      >
        <span {...props(styles.controls)}>
          <FontFamilySelect<CodeFont>
            label="Code font"
            value={codeFont}
            groups={codeFontGroups}
            loading={fonts === undefined}
            onValueChange={(next) => preferences.codeFont.set(next)}
          />
          <FontSize label="Code font size" setting={preferences.codeFontSize} min={11} max={15} />
        </span>
      </SettingsRow>
    </>
  );
}

function DockIconRow(): ReactElement | null {
  const bridge = getShellBridge();
  const settings = useShellValue(
    () => bridge.getGeneralSettings(),
    (listener) => bridge.onGeneralSettingsChange(listener),
  );
  const change = useMutation({
    mutationFn: (dockIcon: ShellDockIcon) => bridge.setGeneralSettings({ dockIcon }),
    onError: (cause) =>
      toast.add({ type: "error", title: `Couldn't change the Dock icon: ${errorMessage(cause)}` }),
  });

  if (bridge.platform !== "darwin" || settings?.dockIcon === undefined) return null;

  return (
    <SettingsRow title="Dock icon" description="System is day in light mode and night in dark mode">
      <OptionSelect
        label="Dock icon"
        options={DOCK_ICONS}
        value={settings.dockIcon}
        xstyle={settingsStyles.valueField}
        onValueChange={(dockIcon) => change.mutate(dockIcon)}
      />
    </SettingsRow>
  );
}

export function AppearanceSettings(): ReactElement {
  return (
    <>
      <SettingsSection>
        <ModeRow />
        <DockIconRow />
      </SettingsSection>
      <ThemeSection />
      <SettingsSection>
        <FontRows />
        <CodeThemeRow />
        <SwitchRow setting={preferences.fullWidthChat} title="Full-width chat" />
      </SettingsSection>
    </>
  );
}

const TILE_MIN_WIDTH = 72;

const styles = create({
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
  slider: { width: 180, minWidth: 0, flex: "0 1 auto", paddingBlock: space.s2 },
  hueSwatch: {
    position: "relative",
    display: "block",
    flexShrink: 0,
    width: glyph.md,
    height: glyph.md,
    borderRadius: radius.pill,
  },
  advancedTrigger: {
    minHeight: settings.rowMinHeight,
    padding: settings.rowPadding,
  },
  advancedPanel: { display: "flex", flexDirection: "column" },
  size: { width: 104, flexShrink: 0 },
  custom: { display: "flex", flexDirection: "column", gap: space.s2, paddingBlockStart: space.s3 },
  customTabs: { alignSelf: "flex-start", marginInline: space.s3 },
  customPanel: { display: "flex", flexDirection: "column" },
});
