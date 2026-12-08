import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat, IdEntry, IdPush } from "@nyte-ai/sdk/server";
import type { ProgramStatus } from "../lib/program-status.ts";
import type { ComposerOp } from "../model/effect.ts";

/** Everything an effect may touch. Handlers reach the server and the terminal through these and nothing else. */
export interface Ports {
  readonly connection: Connection;
  readonly terminal: TerminalPort;
  readonly composer: Handle<(op: ComposerOp) => void>;
  readonly scroll: Handle<(to: "page-up" | "page-down" | "latest") => void>;
  readonly ids: Ids;
}

/** The caller makes the ID of what it creates, which is what makes sending it again safe. */
export interface Ids {
  chat(): IdChat;
  push(): IdPush;
  entry(): IdEntry;
  login(): string;
}

export interface TerminalPort {
  setTitle(title: string): void;
  programStatus(status: ProgramStatus): void;
  /** The chat a restarted terminal should reopen, or null while the server has none for this screen. */
  programResume(chat: IdChat | null): void;
  notify(title: string, body: string): void;
  copy(text: string): void;
  open(url: string): void;
  /** Hands the terminal to the user's editor and answers with what they saved, or null if they didn't. */
  edit(text: string): Promise<string | null>;
}

/** A place a mounted component leaves the thing only it can do, such as moving the composer's cursor. */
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
