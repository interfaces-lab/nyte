import type {
  CompletionCandidate,
  CompletionResult,
  LspCommand,
  LspPosition,
  WorkspaceEdit,
} from "./lsp.ts";

export interface CompletionQueryState {
  readonly line: number;
  readonly start: number;
  readonly requested: LspPosition;
  readonly explicit: boolean;
}

export interface EditOutcome {
  readonly edit: WorkspaceEdit | null;
  readonly command: LspCommand | null;
}

export interface RuntimeRefs {
  session?: CompletionQueryState & { readonly result: CompletionResult };
  asked?: CompletionQueryState;
  rankedPos?: LspPosition;
  compTicket: number;
  compTimer?: ReturnType<typeof setTimeout>;
  compAbort?: AbortController;
  resolveAbort?: AbortController;
  resolved: WeakMap<CompletionCandidate, CompletionCandidate>;
  popupTicket: number;
  popupAbort?: AbortController;
  looking?: { readonly mine: number; readonly caret: LspPosition | undefined };
  hoverAbort?: AbortController;
  dwellTimer?: ReturnType<typeof setTimeout>;
  leaveTimer?: ReturnType<typeof setTimeout>;
  hovered?: { readonly element: HTMLElement; readonly position: LspPosition };
  linked?: HTMLElement;
  modifierHeld: boolean;
  applyingEdit: boolean;
}
