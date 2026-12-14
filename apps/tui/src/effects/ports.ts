import type { Connection, NewFile, SavedHost } from "@nyte-ai/sdk/connect";
import type { IdChat, IdEntry, IdPush } from "@nyte-ai/sdk/server";
import type { ProgramStatus } from "../lib/program-status.ts";
import type { ComposerOp } from "../model/effect.ts";

export interface Ports {
  readonly connection: Connection;
  readonly terminal: TerminalPort;
  readonly composer: Handle<(op: ComposerOp) => void>;
  readonly scroll: Handle<(to: "page-up" | "page-down" | "latest") => void>;
  readonly ids: Ids;
  /** What only a TUI on another Mac than the server's does; null on the server's own Mac. */
  readonly remote: RemotePort | null;
}

/** How asking to pair from a link ended: paired, now saved; refused in words to show; or given up. */
export type JoinOutcome =
  | { readonly kind: "paired"; readonly host: SavedHost }
  | { readonly kind: "failed"; readonly text: string }
  | { readonly kind: "cancelled" };

export interface RemotePort {
  /** Asks the server a pairing link names to pair this Mac, saving it once it does. */
  join(
    link: string,
    told: { readonly host: (name: string) => void; readonly code: (code: string) => void },
    signal: AbortSignal,
  ): Promise<JoinOutcome>;
  /** Connects again, now as the owner of `host`. */
  rejoin(host: SavedHost): void;
  /** Where on the server a chat started in `cwd` here works. */
  startFolder(cwd: string, serverHome: string | undefined): Promise<string>;
  /** The files a message names that are only on this Mac, or why it can't go. */
  attachments(
    text: string,
  ): Promise<{ readonly files: readonly NewFile[]; readonly refused: string | null }>;
  /** Opens here the server's port a sign-in page sends the browser back to, before it opens; false if busy here. */
  ensureCallback(url: string): Promise<boolean>;
}

export interface Ids {
  chat(): IdChat;
  push(): IdPush;
  entry(): IdEntry;
  login(): string;
}

export interface TerminalPort {
  setTitle(title: string): void;
  programStatus(status: ProgramStatus): void;
  programResume(chat: IdChat | null): void;
  notify(title: string, body: string): void;
  copy(text: string): void;
  open(url: string): void;
  edit(text: string): Promise<string | null>;
}

export interface Handle<T> {
  attach(value: T): () => void;
  current(): T | null;
}

export function createHandle<T>(): Handle<T> {
  let held: T | null = null;

  return {
    attach(value) {
      held = value;

      return () => {
        if (held === value) held = null;
      };
    },
    current: () => held,
  };
}

export function uuidIds(): Ids {
  return {
    chat: () => `chat_${crypto.randomUUID()}`,
    push: () => `push_${crypto.randomUUID()}`,
    entry: () => `entry_${crypto.randomUUID()}`,
    login: () => `login_${crypto.randomUUID()}`,
  };
}
