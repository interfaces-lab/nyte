import type { SignatureHelpView } from "./lsp-features.ts";
import type { LspPosition } from "./lsp.ts";

export interface SignatureHelpState {
  readonly anchor: DOMRect;
  readonly help: SignatureHelpView;
  readonly selected: number;
}

const SIGNATURE_TRIGGERS: ReadonlySet<string> = new Set(["(", ","]);

const SIGNATURE_RETRIGGERS: ReadonlySet<string> = new Set([")"]);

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
  readonly caret: () => LspPosition | undefined;
  readonly anchor: (position: LspPosition) => DOMRect | undefined;
  readonly show: (state: SignatureHelpState | undefined) => void;
}

export class SignatureHelp {
  private readonly deps: SignatureHelpDeps;

  private state: SignatureHelpState | undefined;

  private ticket = 0;

  private abort: AbortController | undefined;

  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(deps: SignatureHelpDeps) {
    this.deps = deps;
  }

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

  typed(character: string | undefined): void {
    if (character !== undefined && SIGNATURE_TRIGGERS.has(character)) {
      return this.trigger(2, character);
    }
    if (!this.shownOrAsked) return;
    if (character !== undefined && SIGNATURE_RETRIGGERS.has(character)) {
      return this.trigger(2, character);
    }
    this.schedule();
  }

  caretMoved(): void {
    if (this.shownOrAsked) this.schedule();
  }

  private get shownOrAsked(): boolean {
    return this.abort !== undefined;
  }

  cycle(step: 1 | -1): void {
    const current = this.state;
    const count = current?.help.signatures.length ?? 0;

    if (current !== undefined && count > 1) {
      this.publish({ ...current, selected: (current.selected + step + count) % count });
    }
  }

  reposition(): void {
    const current = this.state;
    const position = this.deps.caret();
    const anchor = position === undefined ? undefined : this.deps.anchor(position);

    if (current === undefined) return;
    if (anchor === undefined) this.close();
    else this.publish({ ...current, anchor });
  }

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
