import { DEFAULT_CODE_VIEW_LAYOUT, getHighlighterIfLoaded } from "@nyte-ai/ui/diffs";
import type { PostRenderPhase } from "@nyte-ai/ui/diffs";
import { PIERRE_EDITOR_HIGHLIGHTER_OPTIONS, PIERRE_TOKEN_CSS } from "@nyte-ai/ui/worker-pool";
import { button, glyph, radius, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, motion, role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";
import { applyDiffScopes } from "../shared/diff-view.tsx";

const DECLARATION_LINK_CSS = `
[data-line] [data-declaration-link] {
  color: ${role.contentAccent};
  text-decoration-line: underline;
  text-decoration-thickness: from-font;
  text-underline-position: from-font;
  cursor: pointer;
}
`;

const EDITOR_CSS = `
${PIERRE_TOKEN_CSS}
:host {
  color-scheme: inherit;
  --diffs-bg: transparent;
}
${DECLARATION_LINK_CSS}
`;

const EDITOR_WIDGET_CSS = `
[data-line][data-editor-active-line]:not([data-selected-line]),
[data-column-number][data-editor-active-line]:not([data-selected-line]) {
  --diffs-computed-editor-active-line-bg: var(
    --nyte-editor-line-highlight,
    color-mix(
      in lab,
      var(--diffs-computed-selected-line-bg) var(--diffs-editor-active-line-source-mix, 100%),
      var(--diffs-selection-emphasis-mix-target)
    )
  );
}
[data-column-number][data-editor-active-line]:not([data-selected-line]) {
  color: var(--nyte-editor-line-number-active, var(--diffs-selection-number-fg));
}
@keyframes nyte-marker-popover-in {
  from {
    opacity: 0;
    transform: translateY(-2px) scale(0.985);
  }
}
[data-editor-widget] {
  z-index: 10;
  border: 0;
  border-radius: ${radius.control};
  background-color: ${role.popupMaterial};
  backdrop-filter: ${appearance.popupMaterialFilter};
  box-shadow: ${shadow.shadowLg}, inset 0 0 0 1px ${role.strokeTertiary};
  color: ${role.contentPrimary};
  font-family: ${type.fontSans};
  font-size: ${type.fontSm};
  line-height: ${type.leadingSm};
  letter-spacing: ${type.letterBase};
}
@media (forced-colors: active) {
  [data-editor-widget] {
    border: 1px solid CanvasText;
  }
}
[data-marker-popover] {
  min-width: 0;
  max-width: min(480px, var(--popover-available-width));
  padding: 0;
  border-radius: ${radius.card};
  background-color: ${role.popupMaterial};
  box-shadow: ${shadow.shadowLg}, inset 0 0 0 1px ${role.strokeTertiary};
  color: ${role.contentPrimary};
  animation-name: nyte-marker-popover-in;
  animation-duration: ${motion.durationFast};
  animation-timing-function: ${motion.easeOutQuint};
}
@media (prefers-reduced-motion: reduce) {
  [data-marker-popover] {
    animation-name: none;
  }
}
[data-marker-popover][data-marker-error] {
  --_diagnostic-accent: var(--nyte-diagnostic-error, var(--diffs-marker-bg));
}
[data-marker-popover][data-marker-warning] {
  --_diagnostic-accent: var(--nyte-diagnostic-warning, var(--diffs-marker-bg));
}
[data-marker-popover][data-marker-info] {
  --_diagnostic-accent: var(--nyte-diagnostic-info, var(--diffs-marker-bg));
}
[data-marker-popover][data-marker-hint] {
  --_diagnostic-accent: ${role.contentTertiary};
}
[data-diagnostic] {
  display: flex;
  flex-direction: column;
}
[data-diagnostic-body] {
  display: flex;
  align-items: flex-start;
  gap: ${space.s2};
  padding-block: ${space.s2};
  padding-inline: ${space.s3};
}
[data-diagnostic-icon] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: ${glyph.sm};
  height: ${type.leadingBase};
  color: var(--_diagnostic-accent, ${role.contentSecondary});
}
[data-diagnostic-icon] svg {
  display: block;
  width: ${glyph.sm};
  height: ${glyph.sm};
}
[data-diagnostic-column] {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: ${space.s0_5};
  min-width: 0;
}
[data-diagnostic-text] {
  margin: 0;
  color: ${role.contentPrimary};
  font-size: ${type.fontBase};
  line-height: ${type.leadingBase};
  white-space: pre-wrap;
  text-wrap: pretty;
  overflow-wrap: anywhere;
}
[data-diagnostic-meta] {
  color: ${role.contentSecondary};
  font-size: ${type.fontSm};
  line-height: ${type.leadingSm};
  overflow-wrap: anywhere;
}
[data-diagnostic-footer] {
  display: flex;
  align-items: center;
  gap: ${space.s0_5};
  padding-block: ${space.s1};
  padding-inline: ${space.s1_5};
  box-shadow: inset 0 1px 0 ${role.strokeQuaternary};
}
[data-diagnostic-action] {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: ${space.s1_5};
  flex-shrink: 0;
  min-height: ${target.min};
  margin: 0;
  padding-block: 0;
  padding-inline: ${space.s2};
  border: 0;
  border-radius: ${button.radiusSm};
  background-color: ${role.fillTertiary};
  color: ${role.contentPrimary};
  font-family: ${type.fontSans};
  font-size: ${type.fontSm};
  line-height: ${type.leadingSm};
  cursor: ${appearance.cursorInteractive};
  user-select: none;
  transition-property: background-color, color;
  transition-duration: ${motion.durationFast};
  transition-timing-function: ${motion.easeOut};
}
@media (hover: hover) and (pointer: fine) {
  [data-diagnostic-action]:hover {
    background-color: ${role.fillSecondary};
  }
}
[data-diagnostic-action]:active {
  background-color: ${role.fillPrimary};
}
[data-diagnostic-action]:focus-visible {
  outline: 1px solid ${appearance.focusRing};
  outline-offset: -1px;
}
[data-diagnostic-action] kbd {
  color: ${role.contentSecondary};
  font-family: ${type.fontSans};
  font-size: inherit;
  line-height: inherit;
}
`;

let widgetSheet: CSSStyleSheet | undefined;

/** Adopted into the editor shadow root so unlayered rules beat Pierre's unlayered widget defaults. */
export function editorWidgetSheet(): CSSStyleSheet {
  if (widgetSheet === undefined) {
    widgetSheet = new CSSStyleSheet();
    widgetSheet.replaceSync(EDITOR_WIDGET_CSS);
  }

  return widgetSheet;
}

const EDITOR_LAYOUT = { ...DEFAULT_CODE_VIEW_LAYOUT, paddingTop: 0 };

const metricsBySize = new Map<number, { readonly lineHeight: number }>();

function codeViewMetrics(codeFontSize: number) {
  const held = metricsBySize.get(codeFontSize);

  if (held !== undefined) return held;
  const made = { lineHeight: Math.ceil((codeFontSize * 20) / 12) };
  metricsBySize.set(codeFontSize, made);

  return made;
}

export function editorViewOptions(input: {
  readonly theme: "light" | "dark";
  readonly lineNumbers: boolean;
  readonly wordWrap: boolean;
  readonly codeFontSize: number;
}) {
  return {
    ...PIERRE_EDITOR_HIGHLIGHTER_OPTIONS,
    themeType: input.theme,
    unsafeCSS: EDITOR_CSS,
    disableFileHeader: true,
    layout: EDITOR_LAYOUT,
    itemMetrics: codeViewMetrics(input.codeFontSize),
    disableLineNumbers: !input.lineNumbers,
    overflow: input.wordWrap ? ("wrap" as const) : ("scroll" as const),
    onPostRender: colorChanges,
    searchOptions: { disableShortcuts: true },
    pointerEventsOnScroll: true,
  };
}

/**
 * Paints an editor with colours from its syntax theme that Pierre's editor mixes on its own
 * otherwise. These are the line numbers (`editorLineNumber.foreground` and
 * `editorLineNumber.activeForeground`), the current line's fill (`editor.lineHighlightBackground`,
 * when it isn't fully transparent) and the marks over the text (`editor.wordHighlightBackground`,
 * `editor.wordHighlightStrongBackground` and `editor.snippetTabstopHighlightBackground`).
 *
 * The colours are set on the host element, so they beat the shadow root's `:host` rules. A colour
 * the theme lacks is removed. Does nothing until the file's theme has loaded.
 */
export function paintEditorTheme(host: HTMLElement, file: ThemedFile): void {
  const { theme, themeType } = file.options;

  if (typeof theme !== "object") return;
  const colors = getHighlighterIfLoaded({ theme })?.getTheme(
    themeType === "dark" ? theme.dark : theme.light,
  ).colors;

  if (colors === undefined) return;
  const highlight = colors["editor.lineHighlightBackground"]?.trim();
  const number = colors["editorLineNumber.foreground"];

  paint(host, "--nyte-editor-line-highlight", opaque(highlight) ? highlight : undefined);
  paint(host, "--nyte-editor-line-number-active", colors["editorLineNumber.activeForeground"]);
  paint(host, "--nyte-editor-word-highlight", colors["editor.wordHighlightBackground"]);
  paint(
    host,
    "--nyte-editor-word-highlight-strong",
    colors["editor.wordHighlightStrongBackground"],
  );
  paint(
    host,
    "--nyte-editor-snippet-placeholder",
    colors["editor.snippetTabstopHighlightBackground"],
  );
  paint(
    host,
    "--diffs-fg-number",
    number === undefined ? undefined : `var(--diffs-fg-number-override, ${number})`,
  );
}

/** The part of a Pierre `File` or `FileDiff` that names its themes. */
export interface ThemedFile {
  readonly options: {
    readonly theme?: string | { readonly light: string; readonly dark: string };
    readonly themeType?: string;
  };
}

function paint(host: HTMLElement, property: string, value: string | undefined): void {
  if (value === undefined) host.style.removeProperty(property);
  else if (host.style.getPropertyValue(property) !== value) host.style.setProperty(property, value);
}

function opaque(color: string | undefined): color is string {
  if (color === undefined || color === "" || color === "transparent") return false;
  const hex = /^#(?:[0-9a-f]{3}([0-9a-f])|[0-9a-f]{6}([0-9a-f]{2}))$/iu.exec(color);

  return hex === null || !/^0+$/u.test(hex[1] ?? hex[2] ?? "");
}

export function colorChanges(...[node, , phase]: [HTMLElement, unknown, PostRenderPhase]): void {
  if (phase !== "unmount") applyDiffScopes(node);
}
