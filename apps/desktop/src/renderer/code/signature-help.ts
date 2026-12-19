import type { SignatureHelpView } from "./lsp-features.ts";
import type { LspPosition } from "./lsp.ts";

/** What the parameter hints popup shows: the server's answer, the overload picked, and where the caret is. */
export interface SignatureHelpState {
  /** The caret's box on screen, which the popup sits against. */
  readonly anchor: DOMRect;
  /** The server's answer. */
  readonly help: SignatureHelpView;
  /** The overload shown, as an index into `help.signatures`. */
  readonly selected: number;
}

/**
 * The characters that open parameter hints. Nyte's language passthrough doesn't hand the server's
 * `signatureHelpProvider` to the editor, so these are the ones every common server lists. `tsc --lsp` adds `<`.
 */
export const SIGNATURE_TRIGGERS: ReadonlySet<string> = new Set(["(", ","]);

/** Characters that ask again while the hints are open: `)` closes them when it ends the call. */
export const SIGNATURE_RETRIGGERS: ReadonlySet<string> = new Set([")"]);

const RETRIGGER_MS = 60;
const ANCHOR_FRAMES = 4;

interface SignatureHelpDeps {
  readonly request: (input: {
    readonly position: LspPosition;
    readonly triggerKind: 1 | 2 | 3;
    readonly triggerCharacter?: string;
    readonly active?: SignatureHelpView & { readonly selected: number };
    readonly signal: AbortSignal;
  }) => Promise<SignatureHelpView | undefined>;
  /** The caret, when there is exactly one and it selects nothing. */
  readonly caret: () => LspPosition | undefined;
  readonly anchor: (position: LspPosition) => DOMRect | undefined;
  readonly show: (state: SignatureHelpState | undefined) => void;
}

/**
 * Parameter hints, the way VS Code shows them: asked for on `(` and `,` or by command, asked again as the caret
 * moves or the call is typed, and closed when the server has no signature for the caret, which is when it leaves
 * the call. An overload the user picked stays picked while the server still offers it.
 */
export class SignatureHelp {
  private readonly deps: SignatureHelpDeps;

  private state: SignatureHelpState | undefined;

  private ticket = 0;

  private abort: AbortController | undefined;

  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(deps: SignatureHelpDeps) {
    this.deps = deps;
  }

  /** Asks the server now. `kind` is the LSP trigger kind: 1 invoked, 2 a trigger character, 3 a content change. */
  trigger(kind: 1 | 2 | 3, character?: string): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const position = this.deps.caret();

    if (position === undefined) return this.close();
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    this.ticket += 1;
    const mine = this.ticket;
    const active =
      this.state === undefined ? undefined : { ...this.state.help, selected: this.state.selected };

    void this.deps
      .request({
        position,
        triggerKind: kind,
        ...(character === undefined ? {} : { triggerCharacter: character }),
        ...(active === undefined ? {} : { active }),
        signal: controller.signal,
      })
      .catch(() => undefined)
      .then((help) => {
        if (mine !== this.ticket || controller.signal.aborted) return;
        if (help === undefined) return this.close();
        this.place(position, help, mine, ANCHOR_FRAMES);
      });
  }

  /** Follows one typed character, or a change that wasn't one character when it is undefined. */
  typed(character: string | undefined): void {
    if (character !== undefined && SIGNATURE_TRIGGERS.has(character)) {
      return this.trigger(2, character);
    }
    if (this.state === undefined) return;
    if (character !== undefined && SIGNATURE_RETRIGGERS.has(character)) {
      return this.trigger(2, character);
    }
    this.schedule();
  }

  /** Asks again once the caret settles, while the hints are open. */
  caretMoved(): void {
    if (this.state !== undefined) this.schedule();
  }

  /** Shows the next or previous overload. */
  cycle(step: 1 | -1): void {
    const current = this.state;
    const count = current?.help.signatures.length ?? 0;

    if (current !== undefined && count > 1) {
      this.publish({ ...current, selected: (current.selected + step + count) % count });
    }
  }

  /** Moves the popup with the caret as the editor scrolls, or closes it once the caret's line isn't drawn. */
  reposition(): void {
    const current = this.state;
    const position = this.deps.caret();
    const anchor = position === undefined ? undefined : this.deps.anchor(position);

    if (current === undefined) return;
    if (anchor === undefined) this.close();
    else this.publish({ ...current, anchor });
  }

  /** Hides the hints and drops any answer still on its way. */
  close(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.abort?.abort();
    this.abort = undefined;
    this.ticket += 1;
    if (this.state === undefined) return;
    this.publish(undefined);
  }

  private place(
    position: LspPosition,
    help: SignatureHelpView,
    mine: number,
    frames: number,
  ): void {
    if (mine !== this.ticket) return;
    const anchor = this.deps.anchor(position);

    if (anchor !== undefined) {
      const picked = this.state?.help.signatures[this.state.selected]?.label;
      const kept = help.signatures.findIndex((signature) => signature.label === picked);

      return this.publish({ anchor, help, selected: kept >= 0 ? kept : help.activeSignature });
    }
    if (frames <= 0) return this.close();
    requestAnimationFrame(() => this.place(position, help, mine, frames - 1));
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.trigger(3), RETRIGGER_MS);
  }

  private publish(state: SignatureHelpState | undefined): void {
    this.state = state;
    this.deps.show(state);
  }
}
