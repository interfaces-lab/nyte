import type { Connection } from "@nyte-ai/sdk/connect";
import type { Editor } from "@nyte-ai/ui/diffs/edit";
import type { Dispatch, SetStateAction } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { loadTargetLines, rangeCoversPosition } from "./hover-doc.tsx";
import { findEveryUse, unavailableReason, uncheckedNote } from "./engine.ts";
import type { Answer } from "./engine.ts";
import { prepareCallHierarchy, requestCallHierarchyCalls } from "./lsp-features.ts";
import type { CallHierarchyNode } from "./lsp-features.ts";
import { lookupReferences, lookupTargets, requestDocumentSymbols } from "./lsp-navigation.ts";
import type {
  DefinitionTarget,
  LspFileRequest,
  LspPosition,
  LspPositionRequest,
  LspRange,
} from "./lsp.ts";
import { PEEK_LINES } from "./peek.tsx";
import { locationKey } from "./popups.tsx";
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
  const showLocations = (
    place: DOMRect,
    title: string,
    targets: readonly DefinitionTarget[],
    mine: number,
    findingMore?: true,
  ): void => {
    input.setPopup({
      kind: "locations",
      anchor: place,
      title,
      items: targets.map((target) => ({ target, snippet: "" })),
      loadingSnippets: true,
      findingMore,
    });
    void targetLines(targets).then((lines) => {
      if (input.popupTicket() !== mine) return;
      input.setPopup((cur) =>
        cur?.kind === "locations"
          ? {
              ...cur,
              loadingSnippets: false,
              items: cur.items.map(({ target, snippet }) => ({
                target,
                snippet: (lines.get(target.path)?.[target.line - 1] ?? snippet).trim(),
              })),
            }
          : cur,
      );
    });
  };
  const goOrPick = (
    place: DOMRect,
    targets: readonly DefinitionTarget[],
    title: string,
    emptyMessage: string,
    inSplit: boolean,
    mine: number,
    from?: LspPosition,
  ): void => {
    const first = targets[0];

    if (first === undefined) return input.showMessage(place, emptyMessage);
    if (
      targets.length > 1 ||
      (from !== undefined && rangeCoversPosition(first, input.path, from))
    ) {
      return showLocations(place, title, targets, mine);
    }
    input.closePopup();
    input.onNavigate?.(first, inSplit);
  };
  const addMissedUses = async (
    request: Parameters<typeof findEveryUse>[0],
    emptyMessage: string,
    mine: number,
  ): Promise<void> => {
    const { uses, answer } = await findEveryUse(request).catch((cause: unknown) => ({
      uses: [],
      answer: { state: "unavailable", reason: errorMessage(cause) } satisfies Answer,
    }));

    if (input.popupTicket() !== mine) return;
    const unavailable = unavailableReason(answer);

    input.setPopup((cur) => {
      if (cur?.kind !== "locations") return cur;
      const listed = new Set(cur.items.map(({ target }) => locationKey(target)));
      const items = [
        ...cur.items,
        ...uses.filter(
          ({ target }) => reachable([target]).length > 0 && !listed.has(locationKey(target)),
        ),
      ];

      if (items.length === 0) {
        return {
          kind: "message",
          anchor: cur.anchor,
          message: unavailable === undefined ? emptyMessage : LOOKUP_TEXT.references[1],
          detail: unavailable ?? uncheckedNote(answer),
          busy: false,
        };
      }

      return {
        ...cur,
        items,
        findingMore: false,
        note:
          unavailable === undefined
            ? uncheckedNote(answer)
            : `Lists only what the language server has loaded: ${unavailable}`,
      };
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
          : await requestDocumentSymbols({ ...input.fileReq(signal), path: target.path }).catch(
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
    input.runPopupTask(place, ...LOOKUP_TEXT[mode], async (signal, mine) => {
      const request = input.posReq(position, signal);
      const targets =
        mode === "references"
          ? []
          : reachable(await lookupTargets(request, mode === "peek" ? "definition" : mode));

      if (mode === "peek") return showPeek(place, word?.name ?? "", targets, signal, mine);
      const atDeclaration =
        mode === "definition" &&
        targets.some((target) => rangeCoversPosition(target, input.path, position));

      if (mode === "references" || atDeclaration) {
        if (input.popupTicket() !== mine) return;
        const asked = { ...request, includeDeclaration: mode === "references" };
        const uses = reachable(await lookupReferences(asked));

        if (input.popupTicket() !== mine) return;
        const [title, empty] =
          mode === "references" ? named("References", "to") : named("Usages", "of");

        if (!input.connection.supports("code.references")) {
          return goOrPick(place, uses, title, empty, inSplit && atDeclaration, mine, position);
        }
        showLocations(place, title, uses, mine, true);
        void addMissedUses(asked, empty, mine);

        return;
      }
      if (input.popupTicket() !== mine) return;
      const [title, empty] =
        mode === "implementation"
          ? named("Implementations", "of")
          : mode === "typeDefinition"
            ? ["Choose Type Definition", "No type definition found"]
            : ["Choose Definition", "No definition found"];

      goOrPick(place, targets, title, empty, inSplit, mine);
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
