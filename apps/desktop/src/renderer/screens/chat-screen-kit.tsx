import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ChatsChange,
  ChatsRow,
  ChatsWorkChange,
  ResourcesCatalog,
  StoreItem,
} from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { ChatScreen } from "./chat-screen.tsx";
import { ChatStage } from "./chat-stage.tsx";
import { TrustDialogHost } from "./folder-trust.tsx";
import type { ChatScreenProps } from "./chat-screen.tsx";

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

export function fakeConnection(options: {
  readonly snapshot: ChatsChange;
  readonly catalog?: ResourcesCatalog;
  readonly work?: ChatsWorkChange;
  readonly children?: readonly ChatsRow[];
  readonly streams?: Readonly<Record<string, unknown>>;
  readonly answer?: (method: string, params: Record<string, unknown>) => unknown;
}): Fake {
  const calls: Fake["calls"] = [];
  const stub = {
    state: {
      get: () => ({
        kind: "open",
        server: { id: "server", name: "Studio", version: "1", build: "1", schema: "s" },
        sameSchema: true,
      }),
      subscribe: () => () => undefined,
    },
    outbox: {},
    wake: () => undefined,
    close: () => undefined,
    watch: (method: string, _params: unknown, call?: { signal?: AbortSignal }) => {
      const signal = call?.signal;

      if (method === "turns.watch") return once(options.snapshot, signal);

      if (method === "catalog.watch" && options.catalog !== undefined) {
        return once(options.catalog, signal);
      }

      if (method === "work.watch" && options.work !== undefined) return once(options.work, signal);

      const stream = options.streams?.[method];

      if (stream !== undefined) return once(stream, signal);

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
        case "files.list":
          return Promise.resolve({ root: FOLDER, files: [] });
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

export async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function tree(fake: Fake, props: Partial<ChatScreenProps>): ReactElement {
  return (
    <>
      <ChatStage
        connection={fake.connection}
        chatId={props.chatId ?? CHAT}
        fallbackFolder={props.fallbackFolder}
        mac
        screen={{
          modelsView: undefined,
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

/** Renders the screen again in `host` with other props, as its owner would on a new row. */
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
