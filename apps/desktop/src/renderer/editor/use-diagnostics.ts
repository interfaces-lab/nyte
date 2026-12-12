import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Marker, MarkerSeverity } from "@nyte-ai/ui/diffs/edit";
import { diagnosticGlyph } from "@nyte-ai/ui/editor/diagnostic";
import type { LanguageApi } from "./language-api.ts";
import { findLanguage } from "./language-types.ts";
import type {
  DiagnosticSeverity,
  LanguageDiagnostic,
  TextPosition,
  TextRange,
} from "./language-types.ts";
import { editorRange } from "./pierre-language.ts";

const SEVERITIES = {
  error: "error",
  warning: "warning",
  information: "info",
  hint: "hint",
} as const satisfies Record<DiagnosticSeverity, MarkerSeverity>;

interface DiagnosticsInput {
  readonly path: string;
  /** The folder's language API, undefined for a file outside it. */
  readonly api: LanguageApi | undefined;
  readonly mac: boolean;
  readonly readOnly: boolean;
  readonly show: (markers: Marker[]) => void;
  readonly onQuickFix: (range: TextRange) => void;
}

export function useDiagnostics(input: DiagnosticsInput) {
  const held = useRef<Marker[]>([]);
  const shown = useRef<readonly LanguageDiagnostic[]>([]);
  const heldKey = useRef("[]");
  const [problems, setProblems] = useState<{
    readonly path: string;
    readonly list: readonly LanguageDiagnostic[];
  }>();

  const show = useEffectEvent((diagnostics: readonly LanguageDiagnostic[]) => {
    const key = JSON.stringify(diagnostics);

    if (problems?.path !== input.path) setProblems({ path: input.path, list: diagnostics });

    if (key === heldKey.current) return;
    heldKey.current = key;

    const markers = diagnostics.map((diagnostic) =>
      marker(diagnostic, {
        mac: input.mac,
        onQuickFix: input.readOnly ? undefined : input.onQuickFix,
      }),
    );

    held.current = markers;
    shown.current = diagnostics;
    setProblems({ path: input.path, list: diagnostics });
    input.show(markers);
  });

  const api = input.api;
  const path = input.path;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- follows the file's diagnostics on the server while its tab is open
  useEffect(() => {
    if (api === undefined || findLanguage(path) === null) return undefined;
    const stop = new AbortController();

    void follow(api, path, stop.signal, show).catch(() => undefined);

    return () => stop.abort();
  }, [api, path]);

  return {
    followed: problems?.path === path,
    problems: problems?.path === path ? problems.list : [],
    markers: () => held.current,
    diagnosed: (position: TextPosition) =>
      shown.current.some(
        (diagnostic) =>
          comparePosition(diagnostic.range.start, position) <= 0 &&
          comparePosition(position, diagnostic.range.end) <= 0,
      ),
    nearest: (position: TextPosition) =>
      shown.current
        .filter(
          (diagnostic) =>
            diagnostic.range.start.line <= position.line &&
            position.line <= diagnostic.range.end.line,
        )
        .toSorted((left, right) => offset(left.range, position) - offset(right.range, position))
        .at(0)?.range,
  };
}

async function follow(
  api: LanguageApi,
  path: string,
  signal: AbortSignal,
  show: (diagnostics: readonly LanguageDiagnostic[]) => void,
): Promise<void> {
  for await (const diagnostics of api.diagnostics(path, signal)) {
    if (!signal.aborted) show(diagnostics);
  }
}

function marker(
  diagnostic: LanguageDiagnostic,
  options: {
    readonly mac: boolean;
    readonly onQuickFix: ((range: TextRange) => void) | undefined;
  },
): Marker {
  const shown: Marker = {
    ...editorRange(diagnostic.range),
    severity: SEVERITIES[diagnostic.severity],
    message: diagnosticContent(diagnostic, options),
  };

  if (diagnostic.source !== null) shown.source = diagnostic.source;

  return shown;
}

function diagnosticContent(
  diagnostic: LanguageDiagnostic,
  options: {
    readonly mac: boolean;
    readonly onQuickFix: ((range: TextRange) => void) | undefined;
  },
): HTMLElement {
  const root = document.createElement("div");
  root.dataset.diagnostic = "";

  const body = document.createElement("div");
  body.dataset.diagnosticBody = "";

  const icon = document.createElement("span");
  icon.dataset.diagnosticIcon = "";
  icon.setAttribute("aria-hidden", "true");
  icon.append(diagnosticGlyph(diagnostic.severity));

  const column = document.createElement("div");
  column.dataset.diagnosticColumn = "";

  const text = document.createElement("p");
  text.dataset.diagnosticText = "";
  text.textContent = diagnostic.message;
  column.append(text);

  if (diagnostic.source !== null || diagnostic.code !== null) {
    const meta = document.createElement("span");
    meta.dataset.diagnosticMeta = "";
    meta.textContent = [diagnostic.source, diagnostic.code]
      .filter((part): part is string => part !== null)
      .join(" · ");
    column.append(meta);
  }

  body.append(icon, column);
  root.append(body);

  const onQuickFix = options.onQuickFix;

  if (onQuickFix === undefined) return root;

  const footer = document.createElement("div");
  footer.dataset.diagnosticFooter = "";

  const button = document.createElement("button");
  button.type = "button";
  button.dataset.diagnosticAction = "";
  button.append("Quick Fix");

  const keys = document.createElement("kbd");
  keys.textContent = options.mac ? "⌘." : "Ctrl+.";
  button.append(keys);

  button.addEventListener("pointerdown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onQuickFix(diagnostic.range);
  });
  footer.append(button);
  root.append(footer);

  return root;
}

function offset(range: TextRange, position: TextPosition): number {
  if (comparePosition(position, range.start) < 0) {
    return range.start.utf16Column - position.utf16Column;
  }

  return comparePosition(range.end, position) < 0
    ? position.utf16Column - range.end.utf16Column
    : 0;
}

function comparePosition(left: TextPosition, right: TextPosition): number {
  return left.line === right.line ? left.utf16Column - right.utf16Column : left.line - right.line;
}
