import type { Connection } from "@nyte-ai/sdk/connect";
import type { Editor } from "@nyte-ai/ui/diffs/edit";
import type { Dispatch, SetStateAction } from "react";
import { loadTargetLines, rangeCoversPosition } from "./hover-doc.tsx";
import {
  findDefinitions,
  findReferences,
  findUsages,
  readOutline,
  unavailableReason,
  uncheckedNote,
} from "./engine.ts";
import type { Located } from "./engine.ts";
import { lookupTargets, prepareCallHierarchy, requestCallHierarchyCalls } from "./lsp-features.ts";
import type { CallHierarchyNode } from "./lsp-features.ts";
import type {
  DefinitionTarget,
  LspFileRequest,
  LspPosition,
  LspPositionRequest,
  LspRange,
} from "./lsp.ts";
import { PEEK_LINES } from "./peek.tsx";
import type { IntellisensePopupState } from "./popups.tsx";

export type LookupMode = "definition" | "peek" | "references" | "typeDefinition" | "implementation";

const LOOKUP_TEXT: Readonly<Record<LookupMode, readonly [busy: string, error: string]>> = {
  definition: ["Resolving definition…", "Cannot find definition"],
  peek: ["Resolving definition…", "Cannot find definition"],
  typeDefinition: ["Resolving type definition…", "Cannot find type definition"],
  implementation: ["Finding implementations…", "Cannot find implementations"],
  references: ["Finding references…", "Cannot find references"],
};

interface NavigationInput {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly editor: () => Editor<"file"> | undefined;
  readonly outside: boolean;
  readonly onNavigate?: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly posReq: (position: LspPosition, signal?: AbortSignal) => LspPositionRequest;
  readonly fileReq: (signal?: AbortSignal) => LspFileRequest;
  readonly anchorForPosition: (
    position: LspPosition,
    explicitAnchor?: DOMRect,
  ) => {
    readonly word: { readonly name: string; readonly range: LspRange } | undefined;
    readonly place: DOMRect;
  };
  readonly runPopupTask: (
    place: DOMRect,
    busyLabel: string,
    errorLabel: string,
    task: (signal: AbortSignal, mine: number) => Promise<void>,
  ) => void;
  readonly showMessage: (anchor: DOMRect, message: string, detail?: string) => void;
  readonly setPopup: Dispatch<SetStateAction<IntellisensePopupState | undefined>>;
  readonly closePopup: () => void;
  readonly popupTicket: () => number;
}

export function createNavigation(input: NavigationInput) {
  const targetLines = (targets: readonly DefinitionTarget[]) =>
    loadTargetLines({
      connection: input.connection,
      folder: input.folder,
      activePath: input.path,
      activeText: () => input.editor()?.getText(),
      targets,
    });
  const reachable = (targets: readonly DefinitionTarget[]): readonly DefinitionTarget[] =>
    input.outside ? targets : targets.filter((target) => !target.path.startsWith("/"));
  const navigateOrPick = (
    place: DOMRect,
    targets: readonly DefinitionTarget[],
    title: string,
    emptyMessage: string,
    inSplit: boolean,
    mine: number,
    skipDirect?: LspPosition,
    note?: string,
  ): void => {
    const first = targets[0];
    if (first === undefined) return input.showMessage(place, emptyMessage, note);
    if (
      targets.length === 1 &&
      note === undefined &&
      (skipDirect === undefined || !rangeCoversPosition(first, input.path, skipDirect))
    ) {
      input.closePopup();
      input.onNavigate?.(first, inSplit);
      return;
    }
    const known = targets.every((target) => target.text !== undefined);

    input.setPopup({
      kind: "locations",
      anchor: place,
      title,
      items: targets.map((target) => ({ target, snippet: target.text ?? "" })),
      loadingSnippets: !known,
      ...(note === undefined ? {} : { note }),
    });
    if (known) return;
    void targetLines(targets).then((lines) => {
      if (input.popupTicket() !== mine) return;
      input.setPopup((cur) =>
        cur?.kind === "locations"
          ? {
              ...cur,
              loadingSnippets: false,
              items: targets.map((target) => ({
                target,
                snippet: (lines.get(target.path)?.[target.line - 1] ?? "").trim(),
              })),
            }
          : cur,
      );
    });
  };
  const showPeek = async (
    place: DOMRect,
    name: string,
    targets: readonly DefinitionTarget[],
    signal: AbortSignal,
    mine: number,
  ): Promise<void> => {
    const lines = await targetLines(targets);
    const [first, ...others] = await Promise.all(
      targets.map(async (target) => {
        const symbols = target.path.startsWith("/")
          ? []
          : await readOutline({ ...input.fileReq(signal), path: target.path }).then(
              (outline) => outline.symbols,
              () => [],
            );
        const end =
          symbols.find((symbol) => symbol.line === target.line)?.endLine ??
          target.line + PEEK_LINES - 1;

        return {
          target,
          code: (lines.get(target.path) ?? [])
            .slice(target.line - 1, Math.min(end, target.line + PEEK_LINES * 3))
            .join("\n"),
        };
      }),
    );
    if (input.popupTicket() !== mine) return;
    if (first === undefined) return input.showMessage(place, "No definition found");
    input.setPopup({ kind: "peek", anchor: place, name, sources: [first, ...others] });
  };
  const lookupLocations = (
    mode: LookupMode,
    position: LspPosition,
    inSplit: boolean,
    anchor?: DOMRect,
  ): void => {
    const { word, place } = input.anchorForPosition(position, anchor);
    const named = (label: string, prep: string): readonly [string, string] =>
      word === undefined
        ? [label, `No ${label.toLowerCase()} found`]
        : [`${label} ${prep} ${word.name}`, `No ${label.toLowerCase()} ${prep} ${word.name}`];
    const nameStart = word?.range.start ?? position;
    input.runPopupTask(place, ...LOOKUP_TEXT[mode], async (signal, mine) => {
      const request = input.posReq(position, signal);
      let usages = false;
      let found: Located =
        mode === "references"
          ? await findReferences(request)
          : mode === "definition" || mode === "peek"
            ? await findDefinitions(request)
            : { targets: await lookupTargets(request, mode) };
      if (
        mode === "definition" &&
        input.popupTicket() === mine &&
        found.targets.some((target) => rangeCoversPosition(target, input.path, nameStart))
      ) {
        usages = true;
        found = await findUsages(request);
      }
      if (input.popupTicket() !== mine) return;
      const unavailable = unavailableReason(found.answer);
      if (unavailable !== undefined) {
        return input.showMessage(place, LOOKUP_TEXT[mode][1], unavailable);
      }
      const targets = reachable(found.targets);
      if (mode === "peek") {
        await showPeek(place, word?.name ?? "", targets, signal, mine);
        return;
      }
      const [title, empty] =
        mode === "references"
          ? named("References", "to")
          : usages
            ? named("Usages", "of")
            : mode === "implementation"
              ? named("Implementations", "of")
              : mode === "typeDefinition"
                ? ["Choose Type Definition", "No type definition found"]
                : ["Choose Definition", "No definition found"];
      navigateOrPick(
        place,
        targets,
        title,
        empty,
        mode === "references" ? false : inSplit,
        mine,
        mode === "references" ? nameStart : undefined,
        uncheckedNote(found.answer),
      );
    });
  };
  const loadCalls = async (
    place: DOMRect,
    item: CallHierarchyNode,
    direction: "incoming" | "outgoing",
    signal: AbortSignal,
    mine: number,
  ): Promise<void> => {
    const calls = await requestCallHierarchyCalls({ ...input.fileReq(signal), item, direction });
    if (input.popupTicket() === mine) {
      input.setPopup({ kind: "calls", anchor: place, item, direction, calls });
    }
  };
  const showCallHierarchyAt = (position: LspPosition): void => {
    const { word, place } = input.anchorForPosition(position);
    input.runPopupTask(
      place,
      "Preparing call hierarchy…",
      "Cannot show call hierarchy",
      async (signal, mine) => {
        const [item] = await prepareCallHierarchy(input.posReq(position, signal));
        if (input.popupTicket() !== mine) return;
        if (item === undefined) {
          return input.showMessage(
            place,
            word === undefined ? "No call hierarchy here" : `No call hierarchy for ${word.name}`,
          );
        }
        await loadCalls(place, item, "incoming", signal, mine);
      },
    );
  };

  return { lookupLocations, loadCalls, showCallHierarchyAt };
}
