import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Slider } from "@nyte-ai/ui/slider";
import { glyph, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { Deferred } from "../lib/deferred.tsx";
import { nyte } from "../contract/nyte.ts";
import { CHAT_WIDTH, preferences, useSetting } from "../preferences/index.ts";
import { subscribeSystemTransparency, systemReducesTransparency } from "../theme/appearance.ts";
import {
  codeFontFamily,
  localFontFamily,
  localFontSelection,
  uiFontFamily,
} from "../theme/fonts.ts";
import type { CodeFont, UiFont } from "../theme/fonts.ts";
import { FontFamilySelect, fontSelectGroups } from "./font-family-select.tsx";
import type { FontOption } from "./font-family-select.tsx";
import {
  NumberRow,
  SelectRow,
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
  StepsRow,
  SwitchRow,
} from "../settings-rows/rows.tsx";
import { settingsStyles } from "../settings-rows/settings.stylex.ts";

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

function TintSlider({
  label,
  valueText,
  max,
  value,
  onValueChange,
}: {
  readonly label: string;
  readonly valueText: string;
  readonly max: number;
  readonly value: number;
  readonly onValueChange: (value: number) => void;
}): ReactElement {
  return (
    <Slider.Root max={max} value={value} xstyle={styles.tintSlider} onValueChange={onValueChange}>
      <Slider.Control>
        <Slider.Track>
          <Slider.Thumb aria-label={label} aria-valuetext={valueText} />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}

function HueRow(): ReactElement {
  const hue = useSetting(preferences.tintHue);
  const active = useSetting(preferences.tintIntensity) > 0;

  return (
    <SettingsRow title="Hue" description="Tint backgrounds and surfaces toward one color">
      <span {...props(styles.tintControl)}>
        <TintSlider
          label="Tint hue"
          valueText={`${String(hue)} degrees`}
          max={360}
          value={hue}
          onValueChange={(next) => preferences.tintHue.set(next)}
        />
        <span aria-hidden="true" {...props(styles.tintSlot)}>
          <span
            {...props(
              active && surfaceTheme.custom,
              styles.tintSwatch,
              active && styles.tintSwatchActive,
            )}
          />
        </span>
      </span>
    </SettingsRow>
  );
}

function IntensityRow(): ReactElement {
  const intensity = useSetting(preferences.tintIntensity);

  return (
    <SettingsRow
      title="Intensity"
      description="How strongly the tint shows. All the way left turns it off"
    >
      <span {...props(styles.tintControl)}>
        <TintSlider
          label="Tint intensity"
          valueText={`${String(intensity)} percent`}
          max={100}
          value={intensity}
          onValueChange={(next) => preferences.tintIntensity.set(next)}
        />
        <span aria-hidden="true" {...props(styles.tintSlot)} />
      </span>
    </SettingsRow>
  );
}

function ChatWidthRow(): ReactElement {
  const width = useSetting(preferences.chatWidth);

  return (
    <SettingsRow title="Chat width" description="The widest a conversation grows">
      <span {...props(settingsStyles.steps)}>
        <Slider.Root
          min={CHAT_WIDTH.min}
          max={CHAT_WIDTH.max}
          step={CHAT_WIDTH.step}
          value={width}
          xstyle={settingsStyles.stepsSlider}
          onValueChange={(next) => preferences.chatWidth.set(next)}
        >
          <Slider.Control>
            <Slider.Track>
              <Slider.Thumb aria-label="Chat width" aria-valuetext={`${String(width)} pixels`} />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <span aria-hidden="true" {...props(settingsStyles.stepsLabels)}>
          <span>{CHAT_WIDTH.min}px</span>
          <span>{CHAT_WIDTH.max}px</span>
        </span>
      </span>
    </SettingsRow>
  );
}

function ReduceTransparencyRow(): ReactElement {
  const reduced = useSetting(preferences.reduceTransparency);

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
          : "Replace translucent surfaces with opaque backgrounds"
      }
      checked={reduced || system}
      disabled={system}
      onCheckedChange={(next) => preferences.reduceTransparency.set(next)}
    />
  );
}

function FontFamilyRows(): ReactElement {
  const uiFont = useSetting(preferences.uiFont);
  const codeFont = useSetting(preferences.codeFont);
  const fonts = useQuery({ queryKey: ["host", "fonts"], queryFn: () => nyte.host.fonts() });

  const uiFontGroups = fontSelectGroups(
    UI_FONT_OPTIONS,
    fonts.data?.sans ?? [],
    localFontFamily(uiFont),
    localFontSelection,
    uiFontFamily,
    "All Fonts",
  );

  const codeFontGroups = fontSelectGroups(
    CODE_FONT_OPTIONS,
    fonts.data?.monospace ?? [],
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
          loading={fonts.isPending}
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
          loading={fonts.isPending}
          onValueChange={(next) => preferences.codeFont.set(next)}
        />
      </SettingsRow>
    </>
  );
}

function FontSmoothingRow(): ReactElement | null {
  const smoothing = useSetting(preferences.fontSmoothing);

  if (nyte.platform !== "darwin") return null;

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
      <SettingsSection
        title="Agent conversations"
        preview={
          <Deferred entry="previews">{(previews) => <previews.ConversationPreview />}</Deferred>
        }
      >
        <StepsRow
          setting={preferences.toolCalls}
          title="Tool call density"
          description="Compact previews the step that's running. Detailed keeps finished steps open"
          options={[
            { value: "compact", label: "Compact" },
            { value: "balanced", label: "Balanced" },
            { value: "detailed", label: "Detailed" },
          ]}
        />
        <ChatWidthRow />
        <SwitchRow
          setting={preferences.codeBlockWordWrap}
          title="Code block word wrap"
          description="Wrap long lines in chat code blocks instead of scrolling sideways"
        />
      </SettingsSection>
      <SettingsSection
        title="Colors"
        preview={<Deferred entry="previews">{(previews) => <previews.WindowPreview />}</Deferred>}
      >
        <HueRow />
        <IntensityRow />
        <ReduceTransparencyRow />
      </SettingsSection>
      <SettingsSection
        title="Typography"
        preview={
          <Deferred entry="previews">{(previews) => <previews.TypographyPreview />}</Deferred>
        }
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

const styles = create({
  tintControl: { display: "inline-flex", alignItems: "center", gap: space.s2 },
  tintSlider: { width: 120, minWidth: 0, flex: "0 1 auto" },
  tintSlot: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: glyph.lg,
    flexShrink: 0,
  },
  tintSwatch: {
    display: "block",
    width: glyph.lg,
    height: glyph.lg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeTertiary,
    borderRadius: radius.pill,
    backgroundColor: role.fillSecondary,
  },
  tintSwatchActive: { backgroundColor: role.bgInteractiveStrong },
});
