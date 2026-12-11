import type { ChatsAttachment, IdChat, Params, Server, StoreItem } from "@nyte-ai/sdk/server";
import type { ComposerSendInput } from "./composer.tsx";

type ChatClient = Pick<Server, "call">;

export async function sendMessage(
  client: ChatClient,
  chat: IdChat | undefined,
  input: Pick<ComposerSendInput, "text" | "delivery" | "attachments">,
  options: Omit<Params<"chats.create">, "id"> = {},
): Promise<IdChat> {
  const id = chat ?? `chat_${crypto.randomUUID()}`;
  const files: ChatsAttachment[] = [];
  for (const image of input.attachments) {
    const query = new URLSearchParams({ chat: id, id: image.id, name: image.name });
    const response = await fetch(`/api/attachments?${query}`, {
      method: "PUT",
      body: Uint8Array.fromBase64(image.content.data),
    });
    if (!response.ok) throw new Error(`Couldn't upload ${image.name} (${response.status}).`);
    const result: unknown = await response.json();
    if (
      typeof result !== "object" ||
      result === null ||
      !("path" in result) ||
      typeof result.path !== "string" ||
      result.path === ""
    ) {
      throw new Error(`Missing upload path for ${image.name}.`);
    }
    files.push({ path: result.path });
  }
  if (chat === undefined) await client.call("chats.create", { id, ...options });
  await client.call("chats.send", {
    chat: id,
    id: `entry_${crypto.randomUUID()}`,
    text: input.text,
    delivery: input.delivery,
    ...(files.length > 0 ? { files } : {}),
  });
  return id;
}

export async function readQueuedMessage(
  client: ChatClient,
  chat: IdChat,
  preview: StoreItem,
): Promise<StoreItem> {
  const { inbox } = await client.call("chats.read", { chat, full_inbox: true });
  const item = inbox.find((row) => row.id === preview.id);
  if (item === undefined) throw new Error("This message is no longer in the queue.");
  if (item.clipped) throw new Error("Couldn't load the entire message.");
  return item;
}

export async function editQueuedMessage(
  client: ChatClient,
  chat: IdChat,
  item: StoreItem,
  text: string,
): Promise<void> {
  if (item.clipped) throw new Error("Couldn't load the entire message.");
  await client.call("inbox.edit", {
    chat,
    item: item.id,
    text,
    files: item.files?.map(({ path }) => ({ path })),
  });
}
