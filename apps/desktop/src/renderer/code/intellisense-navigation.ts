import type { Connection } from "@nyte-ai/sdk/connect";
import type { Editor } from "@nyte-ai/ui/diffs/edit";
import type { Dispatch, SetStateAction } from "react";
import { loadLocationSnippets, rangeCoversPosition } from "./hover-doc.tsx";
import { lookupTargets, prepareCallHierarchy, requestCallHierarchyCalls } from "./lsp-features.ts";
import type { CallHierarchyNode } from "./lsp-features.ts";
import { lookupDefinitions, lookupReferences } from "./lsp.ts";
import type {
  DefinitionTarget,
  LspFileRequest,
  LspPosition,
  LspPositionRequest,
  LspRange,
} from "./lsp.ts";
import type { IntellisensePopupState } from "./popups.tsx";

/** Where a lookup goes: the definition, every reference, the type's definition, or the implementations. */
export type LookupMode = "definition" | "references" | "typeDefinition" | "implementation";

const LOOKUP_TEXT: Readonly<Record<LookupMode, readonly [busy: string, error: string]>> = {
  definition: ["Resolving definition…", "Cannot find definition"],
  typeDefinition: ["Resolving type definition…", "Cannot find type definition"],
  implementation: ["Finding implementations…", "Cannot find implementations"],
  references: ["Finding references…", "Cannot find references"],
};

interface NavigationInput {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly editor: () => Editor<"file"> | undefined;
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

/**
 * The editor's jumps through the language server: to a definition, type definition or implementation, to the
 * references, and through the call hierarchy. One result opens directly, and several open a list to choose from.
 */
export function createNavigation(input: NavigationInput) {
  const navigateOrPick = (
    place: DOMRect,
    targets: readonly DefinitionTarget[],
    title: string,
    emptyMessage: string,
    inSplit: boolean,
    mine: number,
    skipDirect?: LspPosition,
  ): void => {
    const first = targets[0];
    if (first === undefined) return input.showMessage(place, emptyMessage);
    if (
      targets.length === 1 &&
      (skipDirect === undefined || !rangeCoversPosition(first, input.path, skipDirect))
    ) {
      input.closePopup();
      input.onNavigate?.(first, inSplit);
      return;
    }
    input.setPopup({
      kind: "locations",
      anchor: place,
      title,
      items: targets.map((target) => ({ target, snippet: "" })),
      loadingSnippets: true,
    });
    void loadLocationSnippets({
      connection: input.connection,
      folder: input.folder,
      activePath: input.path,
      activeText: () => input.editor()?.getText(),
      targets,
    }).then((items) => {
      if (input.popupTicket() !== mine) return;
      input.setPopup((cur) =>
        cur?.kind === "locations" ? { ...cur, loadingSnippets: false, items } : cur,
      );
    });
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
      let usages = false;
      let targets =
        mode === "references"
          ? await lookupReferences({ ...request, includeDeclaration: true })
          : mode === "definition"
            ? await lookupDefinitions(request)
            : await lookupTargets(request, mode);
      if (
        mode === "definition" &&
        input.popupTicket() === mine &&
        targets.some((target) => rangeCoversPosition(target, input.path, position))
      ) {
        usages = true;
        targets = await lookupReferences({ ...request, includeDeclaration: false });
      }
      if (input.popupTicket() !== mine) return;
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
        mode === "references" ? position : undefined,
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
