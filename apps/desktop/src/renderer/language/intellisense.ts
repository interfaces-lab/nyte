import type { Connection } from "@nyte-ai/sdk/connect";
import { getFiletypeFromFileName } from "@nyte-ai/ui/diffs";
import type { TokenEventBase } from "@nyte-ai/ui/diffs";
import type { Editor, EditorChange } from "@nyte-ai/ui/diffs/edit";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import { continuesWord, WORD_CHARACTER, wordStart } from "./words.ts";
import { lineText } from "../editing/line-text.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { primaryModifier } from "../lib/window-keys.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { requestAutoInsert } from "./auto-close-tag.ts";
import { EditingAssists } from "./editing-assists.ts";
import {
  caretFromSelection,
  codeActionContextFor,
  diagnosticsAtPosition,
  identifierAtPosition,
  mergeDiagnosticRanges,
  selectQuickFixes,
  tokenPosition,
} from "./hover-doc.tsx";
import { editorKeyCommand, readsOnly } from "./intellisense-keys.ts";
import type { EditorKeyCommand, KeyChord } from "./intellisense-keys.ts";
import { formatEditor } from "./intellisense-format.ts";
import type { PopupEdit } from "./intellisense-format.ts";
import { organizeEditorImports } from "./intellisense-organize.ts";
import { createNavigation } from "./intellisense-navigation.ts";
import { createRename, NOTHING_TO_CHANGE } from "./intellisense-rename.ts";
import type { LookupMode } from "./intellisense-navigation.ts";
import {
  executeCommand,
  requestDocumentHighlights,
  requestLinkedEditingRanges,
  requestSignatureHelp,
} from "./lsp-features.ts";
import { requestDocumentSymbols } from "./lsp-navigation.ts";
import {
  applyCompletionToEditor,
  applyWorkspaceEdit,
  rankCompletionCandidates,
  requestCodeActions,
  requestCompletions,
  requestHover,
  resolveCodeAction,
  resolveCompletionItem,
  workspaceEditChanges,
} from "./lsp.ts";
import type { DocumentSymbol } from "./symbols.ts";
import type {
  CodeActionItem,
  CompletionCandidate,
  CompletionResult,
  DefinitionTarget,
  DiagnosticItem,
  LspCommand,
  LspPosition,
  LspRange,
  WorkspaceEdit,
} from "./lsp.ts";
import type { CompletionQueryState, EditOutcome, RuntimeRefs } from "./intellisense-state.ts";
import type {
  CompletionPopupState,
  IntellisensePopupState,
  IntellisensePopupsProps,
} from "./popups.tsx";
import { SignatureHelp } from "./signature-help.ts";
import type { SignatureHelpState } from "./signature-help.ts";

const TRIGGER_CHARS = new Set([".", ":", "/", "<", '"', "'", "@", "#"]);
const AUTO_PAIRS = new Set(["()", "[]", "{}", '""', "''", "``"]);

export interface IntellisenseController {
  readonly popupProps: IntellisensePopupsProps;
  readonly tokenHandlers: {
    readonly onTokenEnter: (token: TokenEventBase, event: PointerEvent) => void;
    readonly onTokenLeave: (token: TokenEventBase) => void;
    readonly onTokenClick: (token: TokenEventBase, event: MouseEvent) => void;
  };
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  /** Goes to the definition of the word under a middle click. */
  readonly onAuxClick: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly onEditChange: (changes: readonly EditorChange[]) => void;
  readonly onSelectionChange: () => void;
  readonly onScroll: () => void;
  readonly attach: (host: HTMLElement) => void;
  readonly actions: {
    readonly triggerCompletion: () => void;
    readonly triggerParameterHints: () => void;
    readonly goToDefinition: (inSplit?: boolean) => void;
    readonly goToTypeDefinition: () => void;
    readonly peekDefinition: () => void;
    readonly goToImplementation: () => void;
    readonly findReferences: () => void;
    readonly showCallHierarchy: () => void;
    readonly startRename: () => void;
    readonly openCodeActions: () => void;
    readonly formatDocument: () => void;
    readonly organizeImports: () => void;
    readonly loadSymbols: () => Promise<readonly DocumentSymbol[]>;
  };
}

interface UseIntellisenseOptions {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly editor: () => Editor<"file"> | undefined;
  readonly container?: () => HTMLElement | null;
  readonly diagnostics?: readonly DiagnosticItem[];
  readonly onNavigate?: (target: DefinitionTarget, inSplit: boolean) => void;
  /** `unavailable` is why the file has no outline, when its language server can't give one. */
  readonly onSymbols?: (symbols: readonly DocumentSymbol[], unavailable?: string) => void;
  readonly flushed: () => Promise<void>;
  /** The window's own keys, taken before {@linkcode editorKeyCommand}'s. */
  readonly keys?: (event: KeyChord, mac: boolean) => EditorKeyCommand | undefined;
  /** For a path outside the folder, which is only read: the file in it whose language server answers. */
  readonly through?: string | undefined;
  /** False while the file is not the one in front, which closes its popups. */
  readonly active?: boolean;
}

export function useIntellisense(options: UseIntellisenseOptions): IntellisenseController {
  const [completion, setCompletion] = useState<CompletionPopupState>();
  const [popup, setPopup] = useState<IntellisensePopupState>();
  const [signature, setSignature] = useState<SignatureHelpState>();
  const mac = getShellBridge().platform === "darwin";
  const refs = useRef<RuntimeRefs>({
    compTicket: 0,
    resolved: new WeakMap(),
    popupTicket: 0,
    modifierHeld: false,
    applyingEdit: false,
  });

  const fileReq = (signal?: AbortSignal) => ({
    connection: options.connection,
    folder: options.folder,
    path: options.path,
    through: options.through,
    flushed: options.flushed,
    ...(signal === undefined ? {} : { signal }),
  });
  const posReq = (position: LspPosition, signal?: AbortSignal) => ({
    ...fileReq(signal),
    line: position.line,
    character: position.character,
  });
  const rangeRect = (range: LspRange): DOMRect | undefined => options.editor()?.getRangeRect(range);
  const pointRect = (position: LspPosition): DOMRect | undefined =>
    rangeRect({ start: position, end: position });
  const fallbackRect = (): DOMRect => {
    const box = options.container?.()?.getBoundingClientRect();
    return box === undefined
      ? new DOMRect(48, 48, 1, 18)
      : new DOMRect(box.left + 24, box.top + 24, 1, 18);
  };
  const anchorForPosition = (position: LspPosition, explicitAnchor?: DOMRect) => {
    const word = identifierAtPosition(lineText(options.editor(), position.line) ?? "", position);
    return {
      word,
      place:
        explicitAnchor ??
        (word === undefined ? undefined : rangeRect(word.range)) ??
        pointRect(position) ??
        fallbackRect(),
    };
  };
  const currentCaret = (): LspPosition | undefined =>
    caretFromSelection(options.editor()?.getViewState().selections?.at(-1));
  const caretRect = (): DOMRect => {
    const caret = currentCaret();
    return (caret === undefined ? undefined : pointRect(caret)) ?? fallbackRect();
  };
  const caretInfo = (): { readonly position: LspPosition; readonly line: string } | undefined => {
    const editor = options.editor();
    const selections = editor?.getViewState().selections;
    const only = selections?.length === 1 ? selections[0] : undefined;
    if (
      editor === undefined ||
      only === undefined ||
      only.start.line !== only.end.line ||
      only.start.character !== only.end.character
    ) {
      return undefined;
    }
    const line = lineText(editor, only.end.line);
    return line === undefined ? undefined : { position: only.end, line };
  };
  const setLinkedToken = (element: HTMLElement | undefined): void => {
    refs.current.linked?.removeAttribute("data-declaration-link");
    refs.current.linked = element;
    element?.setAttribute("data-declaration-link", "");
  };
  const [signatureHelp] = useState(
    () =>
      new SignatureHelp({
        request: ({ position, signal, ...rest }) =>
          requestSignatureHelp({ ...posReq(position, signal), ...rest }),
        caret: () => caretInfo()?.position,
        anchor: pointRect,
        show: setSignature,
      }),
  );
  const [assists] = useState(
    () =>
      new EditingAssists({
        path: options.path,
        editor: options.editor,
        highlights: (position, signal) => requestDocumentHighlights(posReq(position, signal)),
        linkedRanges: (position, signal) => requestLinkedEditingRanges(posReq(position, signal)),
        autoInsert: (position, rest, signal) =>
          requestAutoInsert({ ...posReq(position, signal), ...rest }),
      }),
  );
  const closeCompletion = (): void => {
    const r = refs.current;
    r.applyingEdit = false;
    r.compTicket += 1;
    clearTimeout(r.compTimer);
    r.compAbort?.abort();
    r.resolveAbort?.abort();
    r.compTimer = r.compAbort = r.session = r.asked = r.rankedPos = undefined;
    setCompletion(undefined);
  };
  const closePopup = (): void => {
    const r = refs.current;
    r.popupTicket += 1;
    r.popupAbort?.abort();
    r.hoverAbort?.abort();
    r.popupAbort = r.hoverAbort = r.looking = undefined;
    clearTimeout(r.dwellTimer);
    clearTimeout(r.leaveTimer);
    setPopup(undefined);
  };
  const closeUnpinnedHover = (): void =>
    setPopup((cur) => (cur?.kind === "hover" && !cur.pinned ? undefined : cur));
  const dismissToEditor = (): void => {
    closePopup();
    options.editor()?.focus();
  };
  const showMessage = (anchor: DOMRect, message: string, detail?: string): void => {
    setPopup({ kind: "message", anchor, message, detail, busy: false });
  };
  const takePopup = (): { readonly signal: AbortSignal; readonly mine: number } => {
    const r = refs.current;
    const controller = new AbortController();

    r.popupAbort?.abort();
    r.popupAbort = controller;
    r.looking = undefined;
    r.popupTicket += 1;
    return { signal: controller.signal, mine: r.popupTicket };
  };
  const waitInPopup = (
    { signal, mine }: ReturnType<typeof takePopup>,
    place: DOMRect,
    busyLabel: string,
    errorLabel: string,
    answer: Promise<void>,
  ): void => {
    setPopup((cur) => (cur?.kind === "message" ? undefined : cur));
    const timer = setTimeout(() => {
      if (refs.current.popupTicket === mine) {
        setPopup({ kind: "message", anchor: place, message: busyLabel, busy: true });
      }
    }, 300);
    void answer
      .catch((cause: unknown) => {
        if (!signal.aborted && refs.current.popupTicket === mine) {
          showMessage(place, errorLabel, errorMessage(cause));
        }
      })
      .finally(() => {
        clearTimeout(timer);
        if (refs.current.popupTicket !== mine) return;
        refs.current.looking = undefined;
        setPopup((cur) => (cur?.kind === "message" && cur.busy ? undefined : cur));
      });
  };
  const lookUp = (
    place: DOMRect,
    busyLabel: string,
    errorLabel: string,
    task: (signal: AbortSignal, mine: number) => Promise<void>,
  ): void => {
    closeCompletion();
    const taken = takePopup();
    refs.current.looking = { mine: taken.mine, caret: currentCaret() };
    waitInPopup(taken, place, busyLabel, errorLabel, task(taken.signal, taken.mine));
  };
  const runPopupTask = (...lookup: Parameters<typeof lookUp>): void => {
    signatureHelp.close();
    lookUp(...lookup);
  };
  const applyEdit = (edit: WorkspaceEdit): Promise<void> => {
    refs.current.applyingEdit = true;
    return applyWorkspaceEdit({ ...fileReq(), edit }).finally(() => {
      refs.current.applyingEdit = false;
    });
  };
  const runEditAction = (
    anchor: DOMRect,
    errorTitle: string,
    produce: () => Promise<EditOutcome>,
  ): void => {
    refs.current.popupTicket += 1;
    const mine = refs.current.popupTicket;
    void produce()
      .then(async ({ edit, command }) => {
        if (refs.current.popupTicket !== mine) return;
        const changes = workspaceEditChanges(edit) ? edit : null;
        if (changes === null && command === null) {
          return showMessage(anchor, errorTitle, NOTHING_TO_CHANGE);
        }
        if (changes !== null) await applyEdit(changes);
        if (command !== null) await executeCommand({ ...fileReq(), command });
        if (refs.current.popupTicket === mine) dismissToEditor();
      })
      .catch((cause: unknown) => {
        if (refs.current.popupTicket === mine) showMessage(anchor, errorTitle, errorMessage(cause));
      });
  };
  const applyCodeAction = (anchor: DOMRect, action: CodeActionItem): void => {
    runEditAction(anchor, `Cannot apply ${action.title}`, async () => {
      const resolved =
        action.edit !== null || typeof action.raw["command"] === "string"
          ? action
          : ((await resolveCodeAction({ ...fileReq(), action }).catch(() => undefined)) ?? action);
      return { edit: resolved.edit, command: resolved.command };
    });
  };
  const resolveSelected = (candidate: CompletionCandidate | undefined): void => {
    if (candidate === undefined) return;
    const update = (detail: CompletionCandidate): void =>
      setCompletion((cur) =>
        cur?.ranked[cur.selected]?.item === candidate ? { ...cur, resolvedDetail: detail } : cur,
      );
    const cached = refs.current.resolved.get(candidate);
    if (cached !== undefined) return update(cached);
    if (candidate.documentation !== "" && candidate.detail !== "") return;
    const mine = refs.current.compTicket;
    const resolving = new AbortController();

    refs.current.resolveAbort?.abort();
    refs.current.resolveAbort = resolving;
    void resolveCompletionItem({ ...fileReq(resolving.signal), item: candidate })
      .then((resolved) => {
        if (resolved === undefined) return;
        refs.current.resolved.set(candidate, resolved);
        if (refs.current.compTicket === mine) update(resolved);
      })
      .catch(() => undefined);
  };
  const showCompletionSession = (
    session: CompletionQueryState & { readonly result: CompletionResult },
  ): void => {
    const at = caretInfo();
    const anchor = pointRect({ line: session.line, character: session.start });
    if (
      at === undefined ||
      anchor === undefined ||
      at.position.line !== session.line ||
      !continuesWord(at.line, session.start, at.position.character)
    ) {
      return closeCompletion();
    }
    const ranked = rankCompletionCandidates(
      session.result.items,
      at.line,
      at.position,
      session.start,
    );
    if (ranked.length === 0 && !session.explicit) return closeCompletion();
    refs.current.asked = undefined;
    refs.current.session = { ...session, explicit: false };
    refs.current.rankedPos = at.position;
    const first = ranked[0]?.item;
    setCompletion({ anchor, ranked, selected: 0, resolvedDetail: first });
    resolveSelected(first);
  };
  const beginCompletion = async (
    triggerKind: 1 | 2 | 3,
    explicit: boolean,
    triggerCharacter?: string,
  ): Promise<void> => {
    const at = caretInfo();
    if (at === undefined) return;
    clearTimeout(refs.current.compTimer);
    refs.current.compTimer = undefined;
    refs.current.compAbort?.abort();
    const controller = new AbortController();
    refs.current.compAbort = controller;
    refs.current.compTicket += 1;
    const mine = refs.current.compTicket;
    const query: CompletionQueryState = {
      line: at.position.line,
      start: wordStart(at.line, at.position.character),
      requested: at.position,
      explicit,
    };
    refs.current.asked = query;
    const result = await requestCompletions({
      ...posReq(at.position, controller.signal),
      triggerKind,
      triggerCharacter,
    }).catch((cause: unknown) => {
      if (explicit && !controller.signal.aborted) throw cause;
      return undefined;
    });
    if (refs.current.compTicket === mine && result !== undefined) {
      showCompletionSession({ ...query, result });
    }
  };
  const triggerCompletion = (): void =>
    lookUp(caretRect(), "Finding suggestions…", "Couldn’t find suggestions", () =>
      beginCompletion(1, true),
    );
  const refilterCompletion = (): void => {
    const current = refs.current.session;
    const at = caretInfo();
    if (
      current === undefined ||
      (at !== undefined &&
        refs.current.rankedPos?.line === at.position.line &&
        refs.current.rankedPos.character === at.position.character)
    ) {
      return;
    }
    showCompletionSession(current);
  };
  const acceptCompletion = async (index: number): Promise<void> => {
    const current = refs.current.session;
    const picked = completion?.ranked[index]?.item;
    const editor = options.editor();
    if (current === undefined || picked === undefined || editor === undefined) return;
    const cached = refs.current.resolved.get(picked);
    closeCompletion();
    const mine = refs.current.compTicket;
    const version = editor.getEditState()?.document.version;
    const resolved =
      cached ??
      (picked.additionalTextEdits.length > 0
        ? picked
        : ((await resolveCompletionItem({ ...fileReq(), item: picked }).catch(() => undefined)) ??
          picked));
    const at = caretInfo();
    if (
      refs.current.compTicket !== mine ||
      editor.getEditState()?.document.version !== version ||
      at === undefined
    ) {
      return;
    }
    refs.current.applyingEdit = true;
    const snippet = applyCompletionToEditor(editor, resolved, at, current);
    refs.current.applyingEdit = false;
    if (snippet !== undefined) assists.startSnippet(snippet);
    signatureHelp.caretMoved();
    if (resolved.command !== null) runCompletionCommand(resolved.command);
  };
  const runCompletionCommand = (command: LspCommand): void => {
    if (command.command === "editor.action.triggerParameterHints") return signatureHelp.trigger(1);
    if (command.command === "editor.action.triggerSuggest") return void beginCompletion(1, false);
    void executeCommand({ ...fileReq(), command }).catch((cause: unknown) => {
      showMessage(
        caretRect(),
        `Cannot run ${command.title === "" ? command.command : command.title}`,
        errorMessage(cause),
      );
    });
  };
  const navigation = () =>
    createNavigation({
      ...options,
      posReq,
      fileReq,
      anchorForPosition,
      runPopupTask,
      showMessage,
      setPopup,
      closePopup,
      popupTicket: () => refs.current.popupTicket,
    });
  const showHoverAt = (input: {
    readonly position: LspPosition;
    readonly tokenRange?: LspRange;
    readonly pinned: boolean;
    readonly anchor: () => DOMRect;
    readonly stillValid: () => boolean;
  }): void => {
    if (!input.stillValid()) return;
    refs.current.hoverAbort?.abort();
    const controller = new AbortController();
    refs.current.hoverAbort = controller;
    const signal = controller.signal;
    const diagnostics = diagnosticsAtPosition(
      options.diagnostics ?? [],
      input.position,
      input.tokenRange,
    );
    const openHover = (contents: string, loadingQuickFixes: boolean): void => {
      clearTimeout(refs.current.leaveTimer);
      setPopup((cur) =>
        cur === undefined || cur.kind === "hover" || (cur.kind === "message" && !cur.busy)
          ? {
              kind: "hover",
              anchor: input.anchor(),
              contents,
              position: input.position,
              pinned: input.pinned,
              diagnostics,
              quickFixes: [],
              loadingQuickFixes,
              runningActionId: null,
            }
          : cur,
      );
    };
    const enrichHover = (
      patch: Partial<Extract<IntellisensePopupState, { readonly kind: "hover" }>>,
    ): void => {
      setPopup((cur) =>
        cur?.kind === "hover" &&
        cur.position.line === input.position.line &&
        cur.position.character === input.position.character
          ? { ...cur, ...patch }
          : cur,
      );
    };
    const hoverPromise = requestHover(posReq(input.position, signal)).catch(() => undefined);

    if (diagnostics.length > 0) {
      openHover("", true);
      void requestCodeActions({
        ...fileReq(signal),
        range: mergeDiagnosticRanges(
          diagnostics,
          input.tokenRange ?? { start: input.position, end: input.position },
        ),
        diagnostics,
      })
        .catch((): readonly CodeActionItem[] => [])
        .then((quickFixes) => {
          if (!signal.aborted) enrichHover({ quickFixes, loadingQuickFixes: false });
        });
      void hoverPromise.then((hover) => {
        if (!signal.aborted && hover !== undefined) {
          enrichHover({ contents: hover.contents });
        }
      });
      return;
    }

    void hoverPromise.then((hover) => {
      if (signal.aborted || !input.stillValid()) return;
      if (hover !== undefined) openHover(hover.contents, false);
      else if (!input.pinned) closeUnpinnedHover();
    });
  };
  const renaming = () =>
    createRename({
      editor: options.editor,
      posReq,
      anchorForPosition,
      rangeRect,
      currentCaret,
      runPopupTask,
      showMessage,
      setPopup,
      dismissToEditor,
      popupTicket: () => refs.current.popupTicket,
      takePopup,
      path: options.path,
      setApplyingEdit: (applying) => {
        refs.current.applyingEdit = applying;
      },
    });
  const openCodeActionsAt = (explicitPosition?: LspPosition, explicitAnchor?: DOMRect): void => {
    const editor = options.editor();
    const sel = editor?.getViewState().selections?.at(-1);
    const caret = explicitPosition ?? caretFromSelection(sel);
    if (editor === undefined || caret === undefined) return;
    const place = explicitAnchor ?? pointRect(caret) ?? fallbackRect();
    const selRange: LspRange =
      explicitPosition !== undefined || sel === undefined
        ? { start: caret, end: caret }
        : { start: { ...sel.start }, end: { ...sel.end } };
    const ctx = codeActionContextFor(options.diagnostics ?? [], caret, selRange);
    runPopupTask(
      place,
      "Finding code actions…",
      "No code actions available",
      async (signal, mine) => {
        const actions = await requestCodeActions({ ...fileReq(signal), ...ctx });
        if (refs.current.popupTicket !== mine) return;
        if (actions.length === 0) showMessage(place, "No code actions available");
        else setPopup({ kind: "actions", anchor: place, actions, runningId: null });
      },
    );
  };
  const editInPopup = (
    busyLabel: string,
    errorLabel: string,
    task: (popup: PopupEdit) => Promise<void>,
  ): void => {
    const taken = takePopup();
    closeCompletion();
    signatureHelp.close();
    waitInPopup(
      taken,
      caretRect(),
      busyLabel,
      errorLabel,
      task({
        request: fileReq(taken.signal),
        current: () => refs.current.popupTicket === taken.mine,
        say: (message, detail) => showMessage(caretRect(), message, detail),
      }),
    );
  };
  const formatDocument = (): void =>
    editInPopup("Formatting…", "Cannot format", (popup) =>
      formatEditor({
        ...popup,
        editor: options.editor,
        apply: (edit) => {
          refs.current.applyingEdit = true;
          edit();
          refs.current.applyingEdit = false;
        },
      }),
    );
  const organizeImports = (): void =>
    editInPopup("Organizing imports…", "Cannot organize imports", (popup) =>
      organizeEditorImports({ ...popup, apply: (action) => applyCodeAction(caretRect(), action) }),
    );
  const showHoverAtCaret = (): void => {
    const caret = currentCaret();
    if (caret === undefined) return;
    refs.current.popupTicket += 1;
    const mine = refs.current.popupTicket;
    showHoverAt({
      position: caret,
      pinned: true,
      anchor: () => pointRect(caret) ?? fallbackRect(),
      stillValid: () => refs.current.popupTicket === mine,
    });
  };
  const lookupAtCaret = (mode: LookupMode, inSplit = false): void => {
    const caret = currentCaret();
    if (caret !== undefined) navigation().lookupLocations(mode, caret, inSplit);
  };
  const onModifierEvent = useEffectEvent((event: globalThis.KeyboardEvent | FocusEvent): void => {
    const held = "metaKey" in event && primaryModifier(event, mac) && !event.altKey;
    if (held === refs.current.modifierHeld) return;
    refs.current.modifierHeld = held;
    setLinkedToken(held ? refs.current.hovered?.element : undefined);
  });

  useMountEffect(() => {
    const listener = (event: globalThis.KeyboardEvent | FocusEvent): void => onModifierEvent(event);
    const events = ["keydown", "keyup", "blur"] as const;
    for (const name of events) window.addEventListener(name, listener);
    return () => {
      for (const name of events) window.removeEventListener(name, listener);
      clearTimeout(refs.current.compTimer);
      clearTimeout(refs.current.dwellTimer);
      clearTimeout(refs.current.leaveTimer);
      refs.current.compAbort?.abort();
      refs.current.popupAbort?.abort();
      refs.current.hoverAbort?.abort();
      setLinkedToken(undefined);
      signatureHelp.close();
      assists.dispose();
    };
  });

  const wentBehind = useEffectEvent((): void => {
    closeCompletion();
    signatureHelp.close();
    closePopup();
  });
  // oxlint-disable-next-line nyte-code/no-direct-effect -- the popups are in portals, which hiding the file's panel doesn't hide
  useLayoutEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- it stops the lookups too, which are outside React
    if (options.active === false) wentBehind();
  }, [options.active]);

  const keepHoverOpen = (): void => clearTimeout(refs.current.leaveTimer);
  const scheduleHoverLeave = (): void => {
    clearTimeout(refs.current.leaveTimer);
    refs.current.leaveTimer = setTimeout(closeUnpinnedHover, 280);
  };
  const dismissTransientHover = (): void => {
    clearTimeout(refs.current.dwellTimer);
    refs.current.hoverAbort?.abort();
    refs.current.hoverAbort = undefined;
    setPopup((cur) =>
      cur?.kind === "hover" || (cur?.kind === "message" && !cur.busy) ? undefined : cur,
    );
  };
  const consumeKey = (event: ReactKeyboardEvent<HTMLElement>, run: () => void): void => {
    event.preventDefault();
    event.stopPropagation();
    run();
  };
  const moveSelection = (shown: CompletionPopupState, nextIndex: number): void => {
    const nextItem = shown.ranked[nextIndex]?.item;
    const cached = nextItem === undefined ? undefined : refs.current.resolved.get(nextItem);
    setCompletion({ ...shown, selected: nextIndex, resolvedDetail: cached ?? nextItem });
    resolveSelected(nextItem);
  };
  const actions = {
    triggerCompletion,
    triggerParameterHints: () => signatureHelp.trigger(1),
    goToDefinition: (inSplit = false) => lookupAtCaret("definition", inSplit),
    goToTypeDefinition: () => lookupAtCaret("typeDefinition"),
    peekDefinition: () => lookupAtCaret("peek"),
    goToImplementation: () => lookupAtCaret("implementation"),
    findReferences: () => lookupAtCaret("references"),
    showCallHierarchy: () => {
      const caret = currentCaret();
      if (caret !== undefined) navigation().showCallHierarchyAt(caret);
    },
    startRename: () => renaming().startAt(),
    openCodeActions: () => openCodeActionsAt(),
    formatDocument,
    organizeImports,
    loadSymbols: async () => {
      try {
        const symbols = await requestDocumentSymbols(fileReq());
        options.onSymbols?.(symbols);
        return symbols;
      } catch (cause: unknown) {
        options.onSymbols?.([], errorMessage(cause));
        return [];
      }
    },
  };
  const keyActions: Readonly<Record<EditorKeyCommand, () => unknown>> = {
    ...actions,
    showHover: showHoverAtCaret,
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.nativeEvent.isComposing) return;
    const noMods = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    const keyCommand = options.keys?.(event, mac) ?? editorKeyCommand(event, mac);
    if (completion !== undefined && noMods) {
      const count = completion.ranked.length;
      if (event.key === "Escape") return consumeKey(event, closeCompletion);
      if (count > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const next = (completion.selected + (event.key === "ArrowDown" ? 1 : -1) + count) % count;
        return consumeKey(event, () => moveSelection(completion, next));
      }
      if (count > 0 && (event.key === "PageDown" || event.key === "PageUp")) {
        const step = event.key === "PageDown" ? 10 : -10;
        return consumeKey(event, () =>
          moveSelection(completion, Math.min(count - 1, Math.max(0, completion.selected + step))),
        );
      }
      if (count > 0 && (event.key === "Enter" || event.key === "Tab")) {
        return consumeKey(event, () => void acceptCompletion(completion.selected));
      }
    }
    if (event.key === "Escape" && !event.altKey) {
      if (popup !== undefined) {
        return consumeKey(event, () => {
          closeCompletion();
          dismissToEditor();
        });
      }
      if (signature !== undefined) return consumeKey(event, () => signatureHelp.close());
      if (assists.snippetActive) return consumeKey(event, () => assists.endSnippet());
    }
    if (
      completion === undefined &&
      noMods &&
      (event.key === "ArrowUp" || event.key === "ArrowDown") &&
      (signature?.help.signatures.length ?? 0) > 1
    ) {
      return consumeKey(event, () => signatureHelp.cycle(event.key === "ArrowUp" ? -1 : 1));
    }
    if (
      completion === undefined &&
      event.key === "Tab" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      assists.snippetActive
    ) {
      return consumeKey(event, () => assists.moveSnippet(event.shiftKey ? -1 : 1));
    }
    if (keyCommand !== undefined && (options.through === undefined || readsOnly(keyCommand))) {
      return consumeKey(event, () => void keyActions[keyCommand]());
    }
    if (!["Shift", "Control", "Alt", "Meta", "Escape"].includes(event.key)) dismissTransientHover();
  };
  const onEditChange = (changes: readonly EditorChange[]): void => {
    const assisting = assists.applying;
    assists.edited(changes, refs.current.applyingEdit);
    if (refs.current.applyingEdit || assisting) return;
    if (refs.current.looking !== undefined) closePopup();
    dismissTransientHover();
    const change = changes.length === 1 ? changes[0] : undefined;
    const typed =
      change === undefined
        ? undefined
        : change.text.length === 1
          ? change.text
          : AUTO_PAIRS.has(change.text)
            ? change.text.charAt(0)
            : undefined;
    signatureHelp.typed(typed);
    if (change !== undefined && change.text === "" && refs.current.session !== undefined) {
      return refilterCompletion();
    }
    if (typed === undefined || (!TRIGGER_CHARS.has(typed) && !WORD_CHARACTER.test(typed))) {
      return closeCompletion();
    }
    if (TRIGGER_CHARS.has(typed)) {
      closeCompletion();
      void beginCompletion(2, false, typed);
      return;
    }
    if (refs.current.session !== undefined) {
      refilterCompletion();
      if (refs.current.session.result.incomplete) void beginCompletion(3, false);
      return;
    }
    if (refs.current.asked !== undefined && refs.current.compTimer === undefined) return;
    const at = caretInfo();
    const start = at === undefined ? 0 : wordStart(at.line, at.position.character);
    if (at === undefined || /\p{N}/u.test(at.line.charAt(start))) return;
    clearTimeout(refs.current.compTimer);
    refs.current.asked = { line: at.position.line, start, requested: at.position, explicit: false };
    refs.current.compTimer = setTimeout(() => {
      refs.current.compTimer = undefined;
      void beginCompletion(1, false);
    }, 80);
  };

  return {
    popupProps: {
      completion,
      signature,
      popup,
      language: getFiletypeFromFileName(options.path),
      folder: options.folder,
      onPickCompletion: (index) => void acceptCompletion(index),
      onCloseCompletion: closeCompletion,
      onPickLocation: (target, inSplit) => {
        closePopup();
        options.onNavigate?.(target, inSplit);
      },
      onPickAction: (action) => {
        if (popup?.kind !== "actions" || popup.runningId !== null) return;
        setPopup({ ...popup, runningId: action.id });
        applyCodeAction(popup.anchor, action);
      },
      onPickHoverAction: (action) => {
        if (popup?.kind !== "hover" || popup.runningActionId !== null) return;
        clearTimeout(refs.current.leaveTimer);
        setPopup({ ...popup, pinned: true, runningActionId: action.id });
        applyCodeAction(popup.anchor, action);
      },
      onHoverMoreActions: () => {
        if (popup?.kind !== "hover" || popup.quickFixes.length === 0) return;
        setPopup({
          kind: "actions",
          anchor: popup.anchor,
          actions: selectQuickFixes(popup.quickFixes),
          runningId: null,
        });
      },
      onSubmitRename: (nextName) => {
        if (popup?.kind === "rename") renaming().submit(popup, nextName);
      },
      onCancelRename: dismissToEditor,
      onHoverEnter: keepHoverOpen,
      onHoverLeave: scheduleHoverLeave,
      onClosePopup: closePopup,
      onCycleSignature: (step) => signatureHelp.cycle(step),
      onCloseSignature: () => signatureHelp.close(),
      onSwitchCalls: (direction) => {
        if (popup?.kind !== "calls") return;
        const { anchor, item } = popup;
        runPopupTask(anchor, "Finding calls…", "Couldn’t find calls", (signal, mine) =>
          navigation().loadCalls(anchor, item, direction, signal, mine),
        );
      },
    },
    tokenHandlers: {
      onTokenEnter: (token, event) => {
        const position = tokenPosition(token);
        const tokenRange: LspRange = {
          start: { line: token.lineNumber - 1, character: token.lineCharStart },
          end: { line: token.lineNumber - 1, character: token.lineCharEnd },
        };
        const hovered = { element: token.tokenElement, position };
        refs.current.hovered = hovered;
        refs.current.modifierHeld = primaryModifier(event, mac) && !event.altKey;
        clearTimeout(refs.current.dwellTimer);
        if (refs.current.modifierHeld) return setLinkedToken(token.tokenElement);
        if (event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
        if (
          popup?.kind === "hover" &&
          popup.position.line === position.line &&
          popup.position.character === position.character
        ) {
          return keepHoverOpen();
        }
        if (popup?.kind === "hover" && !popup.pinned) keepHoverOpen();
        const hasDiagnostic =
          diagnosticsAtPosition(options.diagnostics ?? [], position, tokenRange).length > 0;
        refs.current.dwellTimer = setTimeout(
          () => {
            showHoverAt({
              position,
              tokenRange,
              pinned: false,
              anchor: () => hovered.element.getBoundingClientRect(),
              stillValid: () => refs.current.hovered === hovered && !refs.current.modifierHeld,
            });
          },
          hasDiagnostic ? 280 : 400,
        );
      },
      onTokenLeave: (token) => {
        if (refs.current.hovered?.element === token.tokenElement) {
          refs.current.hovered = undefined;
          clearTimeout(refs.current.dwellTimer);
          scheduleHoverLeave();
        }
        if (refs.current.linked === token.tokenElement) setLinkedToken(undefined);
      },
      onTokenClick: (token, event) => {
        if (event.button !== 0 || !primaryModifier(event, mac)) return;
        event.preventDefault();
        setLinkedToken(undefined);
        navigation().lookupLocations(
          event.shiftKey ? "typeDefinition" : "definition",
          tokenPosition(token),
          event.altKey,
          token.tokenElement.getBoundingClientRect(),
        );
      },
    },
    onKeyDown,
    onAuxClick: (event) => {
      const { hovered } = refs.current;
      if (event.button !== 1 || hovered === undefined) return;
      event.preventDefault();
      navigation().lookupLocations(
        "definition",
        hovered.position,
        false,
        hovered.element.getBoundingClientRect(),
      );
    },
    onEditChange,
    onSelectionChange: () => {
      assists.caretMoved();
      if (refs.current.applyingEdit || assists.applying) return;
      signatureHelp.caretMoved();
      const { looking } = refs.current;
      const caret = currentCaret();
      if (
        looking !== undefined &&
        (caret?.line !== looking.caret?.line || caret?.character !== looking.caret?.character)
      ) {
        closePopup();
      }
      if (refs.current.session !== undefined) return refilterCompletion();
      const pending = refs.current.asked;
      const at = caretInfo();
      if (
        pending !== undefined &&
        (at === undefined ||
          at.position.line !== pending.line ||
          !continuesWord(at.line, pending.start, at.position.character))
      ) {
        closeCompletion();
      }
    },
    attach: (host) => assists.attach(host),
    onScroll: () => {
      closeUnpinnedHover();
      signatureHelp.reposition();
      const current = refs.current.session;
      if (current === undefined) return;
      const anchor = pointRect({ line: current.line, character: current.start });
      if (anchor === undefined) closeCompletion();
      else setCompletion((shown) => (shown === undefined ? shown : { ...shown, anchor }));
    },
    actions,
  };
}
