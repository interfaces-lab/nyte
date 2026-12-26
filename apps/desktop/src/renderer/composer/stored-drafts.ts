import { toast } from "@nyte-ai/ui/toast";
import { MODEL_THINKING_LEVELS } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import type { Static } from "typebox";

const strict = { additionalProperties: false } as const;

const fileSchema = Type.Object(
  { path: Type.String(), name: Type.String(), mime: Type.String(), size: Type.Number() },
  strict,
);

const viewFields = {
  document: Type.Object(
    {
      text: Type.String(),
      selectionStart: Type.Integer({ minimum: 0 }),
      selectionEnd: Type.Integer({ minimum: 0 }),
    },
    strict,
  ),
  attachments: Type.Array(
    Type.Object(
      {
        id: Type.String({ minLength: 1 }),
        name: Type.String(),
        upload: fileSchema,
        preview: Type.Optional(Type.String()),
      },
      strict,
    ),
  ),
};

export const storedViewSchema = Type.Object(viewFields, strict);

export type StoredView = Static<typeof storedViewSchema>;

export const storedEditsSchema = Type.Array(
  Type.Object(
    {
      id: Type.String(),
      owner: Type.String({ pattern: "^(chat|tab):." }),
      view: storedViewSchema,
      item: Type.Object(
        {
          id: Type.String({ pattern: "^entry_" }),
          delivery: Type.Enum(["steer", "queue"]),
          text: Type.String(),
          files: Type.Optional(Type.Array(fileSchema)),
        },
        strict,
      ),
      kept: Type.Array(Type.String()),
    },
    strict,
  ),
);

export type StoredEdits = Static<typeof storedEditsSchema>;

export const storedDraftSchema = Type.Object(
  {
    updatedAt: Type.Number(),
    ...viewFields,
    sent: Type.Optional(
      Type.Object(
        {
          id: Type.String({ pattern: "^entry_" }),
          text: Type.String(),
          files: Type.Array(Type.String()),
          as: Type.Optional(Type.String()),
        },
        strict,
      ),
    ),
    starting: Type.Optional(Type.String()),
    ended: Type.Optional(Type.Array(Type.String())),
    chat: Type.Optional(Type.String({ pattern: "^chat_" })),
    start: Type.Optional(
      Type.Object(
        {
          model: Type.Optional(Type.Object({ provider: Type.String(), id: Type.String() }, strict)),
          thinking: Type.Optional(Type.Enum([...MODEL_THINKING_LEVELS])),
          answers: Type.Optional(Type.Enum(["chat", "code"])),
          worktree: Type.Optional(
            Type.Object(
              {
                from: Type.Optional(Type.String({ minLength: 1 })),
                bring: Type.Optional(Type.String({ minLength: 1 })),
              },
              strict,
            ),
          ),
          folder: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
        },
        strict,
      ),
    ),
  },
  strict,
);

export type StoredDraft = Static<typeof storedDraftSchema>;

export type StorageArea = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export function readJson(area: StorageArea, key: string): unknown {
  try {
    const raw = area.getItem(key);

    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function guardWrite(write: () => void): boolean {
  try {
    write();

    return true;
  } catch {
    toast.add({
      type: "error",
      id: "storage-full",
      title: "Storage is full",
      description: "Some changes won't be kept after a reload.",
    });

    return false;
  }
}

export function readBlobPreview(url: string): Promise<string> {
  return fetch(url)
    .then((response) => response.blob())
    .then(blobDataUrl);
}

function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("The preview didn't read as text."));
    });
    reader.addEventListener("error", () => reject(reader.error ?? new Error("Can't read.")));
    reader.readAsDataURL(blob);
  });
}
