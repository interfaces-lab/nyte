import { DEFAULT_CODE_VIEW_LAYOUT, getHighlighterIfLoaded } from "@nyte-ai/ui/diffs";
import type { PostRenderPhase } from "@nyte-ai/ui/diffs";
import { PIERRE_EDITOR_HIGHLIGHTER_OPTIONS, PIERRE_TOKEN_CSS } from "@nyte-ai/ui/worker-pool";
import { radius } from "@nyte-ai/ui/styles/schema.stylex";
import { appearance, role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";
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
  display: none !important;
}
[data-inlay] {
  display: inline-block;
}
[data-inlay][data-padding-left] {
  padding-inline-start: 0.35ch;
}
[data-inlay][data-padding-right] {
  padding-inline-end: 0.35ch;
}
[data-inlay]::before {
  content: attr(data-inlay);
  padding-inline: 0.4ch;
  border-radius: ${radius.indicator};
  background-color: ${role.fillTertiary};
  color: ${role.contentTertiary};
  font-size: calc(1em * 11 / 13);
  line-height: 1;
  font-style: normal;
  font-weight: normal;
}
[data-marker-range][data-marker-hint] {
  box-sizing: border-box;
  border-block-end: 2px dotted ${role.contentTertiary};
  background: none;
  mask: none;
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
