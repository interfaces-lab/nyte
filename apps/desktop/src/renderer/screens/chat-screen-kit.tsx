import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsChange, ChatsRow, ResourcesCatalog, StoreItem } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { vi } from "vitest";
import { ChatScreen } from "./chat-screen.tsx";
import { ChatStage } from "./chat-stage.tsx";
import { TrustDialogHost } from "./folder-trust.tsx";
import type { ChatScreenProps } from "./chat-screen.tsx";
import { settle } from "../../../test/settle.ts";

export const CHAT = "chat_parent";
export const FOLDER = "/work/repo";

export const shot = {
  path: "/srv/attachments/chat_parent/a/shot.png",
  name: "shot.png",
  mime: "image/png",
  size: 3,
};

export interface Fake {
  readonly calls: { readonly method: string; readonly params: Record<string, unknown> }[];
  readonly connection: Connection;
}

export function never<T>(signal: AbortSignal | undefined): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<T>>((resolve) =>
          signal?.addEventListener("abort", () => resolve({ value: undefined, done: true })),
        ),
    }),
  };
}

export function once<T>(value: T, signal: AbortSignal | undefined): AsyncIterable<T> {
  let sent = false;
  const rest = never<T>(signal)[Symbol.asyncIterator]();

  return {
    [Symbol.asyncIterator]: () => ({
      next: () => {
        if (sent) return rest.next();
        sent = true;

        return Promise.resolve({ value, done: false });
      },
    }),
  };
}

async function* onceAfter<T>(
  read: Promise<unknown> | undefined,
  value: T,
  signal: AbortSignal | undefined,
): AsyncIterable<T> {
  if (read !== undefined) await read;
  yield* once(value, signal);
}

export function fakeConnection(options: {
  readonly snapshot: ChatsChange;
  /** Holds the chat's read back until it settles. */
  readonly read?: Promise<unknown>;
  readonly catalog?: ResourcesCatalog;
  readonly children?: readonly ChatsRow[];
  readonly streams?: Readonly<Record<string, unknown>>;
  readonly answer?: (method: string, params: Record<string, unknown>) => unknown;
  readonly supports?: (method: string, param?: string) => boolean;
}): Fake {
  const calls: Fake["calls"] = [];
  const stub = {
    state: {
      get: () => ({
        kind: "open",
        server: { id: "server", name: "Studio", version: "1", build: "1", schema: "s" },
        fit: "fits",
      }),
      subscribe: () => () => undefined,
    },
    outbox: {},
    supports: options.supports ?? (() => true),
    wake: () => undefined,
    close: () => undefined,
    watch: (method: string, _params: unknown, call?: { signal?: AbortSignal }) => {
      const signal = call?.signal;

      if (method === "turns.watch") return onceAfter(options.read, options.snapshot, signal);

      if (method === "catalog.watch" && options.catalog !== undefined) {
        return once(options.catalog, signal);
      }

      const stream = options.streams?.[method];

      if (stream !== undefined) return once(stream, signal);

      if (method === "files.watch") return once({ cursor: "0", root: FOLDER }, signal);

      return never(signal);
    },
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const answered = options.answer?.(method, params);

      if (answered instanceof Error) return Promise.reject(answered);

      if (answered !== undefined) return Promise.resolve(answered);

      switch (method) {
        case "commands.list":
          return Promise.resolve({ commands: [] });
        case "chats.list":
          return Promise.resolve({ chats: options.children ?? [] });
        default:
          return Promise.resolve({});
      }
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls and watches the chat screen makes.
  return { calls, connection: stub as unknown as Connection };
}

export function snapshot(
  inbox: readonly StoreItem[] = [],
  turns: ChatsChange["turns"] = [],
): ChatsChange {
  return {
    read_through: "0",
    chat: { id: CHAT, title: "Parent", folder: FOLDER, held: false },
    turns,
    runs: turns.map((turn) => ({
      id: turn.run,
      status: "completed",
      created_at: turn.created_at,
    })),
    inbox: [...inbox],
  };
}

export const mounted: (() => void)[] = [];

export { settle };

export function mainComposer(host: HTMLElement): HTMLFormElement {
  const form = [
    ...host.querySelectorAll<HTMLFormElement>('form[data-composer-frame="follow-up"]'),
  ].at(-1);

  if (form === undefined) throw new Error("no composer");

  return form;
}

export function composerField(host: HTMLElement): HTMLElement {
  const field = mainComposer(host).querySelector<HTMLElement>('[contenteditable="true"]');

  if (field === null) throw new Error("no composer field");

  return field;
}

export function turnFor(text: string, run: string): ChatsChange["turns"][number] {
  return {
    id: `entry_${run}`,
    run: `run_${run}`,
    created_at: "2026-12-12T00:00:00Z",
    sequence: "1",
    text,
    work: {},
    steps: [],
  };
}

export async function typeInComposer(host: HTMLElement, value: string): Promise<void> {
  const paragraph = composerField(host).querySelector("p");

  if (paragraph === null) throw new Error("no composer paragraph");
  await act(async () => {
    paragraph.textContent = value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function tree(fake: Fake, props: Partial<ChatScreenProps>): ReactElement {
  return (
    <>
      <ChatStage
        connection={fake.connection}
        chatId={props.chatId ?? CHAT}
        fallbackFolder={props.rowFolder}
        mac
        screen={{
          modelsView: props.modelsView,
          activityRecords: props.activityRecords ?? [],
          chats: props.chats ?? [],
          onOpenChat: props.onOpenChat,
          disabled: props.disabled ?? false,
        }}
      >
        <ChatScreen
          connection={fake.connection}
          chatId={CHAT}
          modelsView={undefined}
          activityRecords={[]}
          {...props}
        />
      </ChatStage>
      <TrustDialogHost />
    </>
  );
}

const roots = new WeakMap<HTMLElement, Root>();

export async function rerender(
  host: HTMLElement,
  fake: Fake,
  props: Partial<ChatScreenProps> = {},
): Promise<void> {
  const root = roots.get(host);

  if (root === undefined) throw new Error("render() didn't make this host");
  act(() => root.render(tree(fake, props)));
  await settle();
}

export async function render(
  fake: Fake,
  props: Partial<ChatScreenProps> = {},
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.set(host, root);
  act(() => root.render(tree(fake, props)));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();

  return host;
}

export async function pick(form: HTMLFormElement, file: File): Promise<void> {
  const input = form.querySelector<HTMLInputElement>('input[type="file"]');

  if (input === null) throw new Error("no file input");
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

export async function submit(form: HTMLFormElement): Promise<void> {
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
}

export function stubUpload(): { readonly urls: string[] } {
  const urls: string[] = [];
  vi.stubGlobal("fetch", (input: string | URL | Request) => {
    urls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

    return Promise.resolve(Response.json(shot));
  });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:shot" }));

  return { urls };
}

export function buttonNamed(host: ParentNode, name: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === name ||
      candidate.title === name ||
      candidate.textContent === name,
  );

  if (button === undefined) throw new Error(`no button ${name}`);

  return button;
}

export async function press(button: HTMLButtonElement): Promise<void> {
  await act(async () => {
    button.click();
  });
  await settle();
}
