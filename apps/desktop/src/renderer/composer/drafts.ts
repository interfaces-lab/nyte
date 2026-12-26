import type { IdChat, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { useSyncExternalStore } from "react";
import type { ComposerAttachment } from "./composer.tsx";
import { shownText } from "../shared/message-references.ts";
import { EMPTY_DRAFT, MODEL_THINKING_LEVELS, persistedDraft } from "@nyte-ai/sdk/view";
import type { ComposerDraft, ComposerView } from "@nyte-ai/sdk/view";

const STORAGE_KEY = "nyte.desktop.drafts.v1";

const FLUSH_DEBOUNCE_MS = 200;

const STORED_IMAGE_LIMIT = 256 * 1024;

export type DraftOwner = `chat:${string}` | `tab:${string}`;

export interface DraftWorktree {
  readonly from?: string;
  /** This machine's checkout whose uncommitted work the worktree on another host starts with. */
  readonly bring?: string;
}

export interface DraftStart {
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  readonly answers?: "chat" | "code" | undefined;
  readonly worktree?: DraftWorktree | undefined;
  readonly folder?: string | null;
}

const NO_START: DraftStart = {};

export interface KeptDraft {
  readonly draft: ComposerDraft;
  readonly updatedAt: number;
  readonly chat?: IdChat;
  readonly start?: DraftStart;
}

export interface ListedDraft {
  readonly title: string;
  readonly updatedAt: number;
  readonly chat?: IdChat;
}

type StorageArea = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const strict = { additionalProperties: false } as const;

const fileSchema = Type.Object(
  { path: Type.String(), name: Type.String(), mime: Type.String(), size: Type.Number() },
  strict,
);

const storedDraftSchema = Type.Object(
  {
    updatedAt: Type.Number(),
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

type StoredDraft = Static<typeof storedDraftSchema>;

const indexSchema = Type.Array(Type.String({ pattern: "^(chat|tab):." }));

function namesDraftOwner(value: string): value is DraftOwner {
  return value.startsWith("chat:") || value.startsWith("tab:");
}

function viewHasContent(view: ComposerView): boolean {
  return view.document.text.trim() !== "" || view.attachments.length > 0;
}

export function draftHasContent(draft: ComposerDraft): boolean {
  return viewHasContent(persistedDraft(draft)) || draft.edit !== undefined;
}

function draftTitle(draft: ComposerDraft): string {
  return (
    shownText(persistedDraft(draft).document.text)
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim() ?? ""
  );
}

function readJson(area: StorageArea, key: string): unknown {
  try {
    const raw = area.getItem(key);

    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function guardWrite(write: () => void): void {
  try {
    write();
  } catch {
    toast.add({
      type: "error",
      id: "storage-full",
      title: "Storage is full",
      description: "Some changes won't be kept after a reload.",
    });
  }
}

function readBlobPreview(url: string): Promise<string> {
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

type ImageAttachment = Extract<ComposerAttachment, { readonly kind: "image" }>;

function images(draft: ComposerDraft): readonly ImageAttachment[] {
  return [...draft.composer.attachments, ...(draft.edit?.view.attachments ?? [])].filter(
    (attachment): attachment is ImageAttachment => attachment.kind === "image",
  );
}

export class ComposerDrafts {
  private readonly kept = new Map<DraftOwner, KeptDraft>();
  private readonly keyed = new Map<DraftOwner, Set<() => void>>();
  private readonly listeners = new Set<() => void>();
  private readonly previews = new Map<string, string>();
  private readonly sendingImages = new Map<string, number>();
  private readonly pending = new Set<DraftOwner>();
  private readonly storage: StorageArea | undefined;
  private readonly readPreview: (url: string) => Promise<string>;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private publishTimer: ReturnType<typeof setTimeout> | undefined;
  private savedIndex = "";
  private listed: ReadonlyMap<string, ListedDraft> | undefined;
  private inFolders: ReadonlyMap<string, string | null> | undefined;

  constructor(
    storage?: StorageArea,
    options: {
      readonly readPreview?: (url: string) => Promise<string>;
    } = {},
  ) {
    this.storage = storage;
    this.readPreview = options.readPreview ?? readBlobPreview;
    this.restore();
  }

  previewCount(): number {
    return this.previews.size;
  }

  sending(sent: ComposerView): () => void {
    const held = sent.attachments.filter(
      (attachment): attachment is ImageAttachment => attachment.kind === "image",
    );

    for (const image of held) {
      this.sendingImages.set(image.id, (this.sendingImages.get(image.id) ?? 0) + 1);
    }
    let settled = false;

    return () => {
      if (settled) return;
      settled = true;
      const gone = held.filter((image) => {
        const left = (this.sendingImages.get(image.id) ?? 1) - 1;

        if (left > 0) this.sendingImages.set(image.id, left);
        else this.sendingImages.delete(image.id);

        return left <= 0;
      });

      this.letGo(gone);
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  subscribeKey(owner: DraftOwner, listener: () => void): () => void {
    const listeners = this.keyed.get(owner) ?? new Set<() => void>();
    this.keyed.set(owner, listeners);
    listeners.add(listener);

    return () => {
      listeners.delete(listener);

      if (listeners.size === 0 && this.keyed.get(owner) === listeners) this.keyed.delete(owner);
    };
  }

  read(owner: DraftOwner): KeptDraft | undefined {
    return this.kept.get(owner);
  }

  get(owner: DraftOwner): ComposerDraft {
    return this.kept.get(owner)?.draft ?? EMPTY_DRAFT;
  }

  update(owner: DraftOwner, change: (draft: ComposerDraft) => ComposerDraft): ComposerDraft {
    const previous = this.kept.get(owner);
    const before = previous?.draft ?? EMPTY_DRAFT;
    const draft = change(before);

    if (draft === before) return draft;
    this.kept.set(owner, { ...previous, draft, updatedAt: Date.now() });
    this.changed(owner, persistedDraft(before), persistedDraft(draft));
    this.release(before, draft);

    return draft;
  }

  claimChat(owner: DraftOwner): IdChat {
    const previous = this.kept.get(owner);

    if (previous?.chat !== undefined) return previous.chat;
    const chat: IdChat = `chat_${crypto.randomUUID()}`;
    this.kept.set(owner, { draft: EMPTY_DRAFT, updatedAt: Date.now(), ...previous, chat });
    this.pending.add(owner);
    this.schedule();
    this.emit();

    return chat;
  }

  start(owner: DraftOwner): DraftStart {
    return this.kept.get(owner)?.start ?? NO_START;
  }

  choose(owner: DraftOwner, choice: DraftStart): void {
    const previous = this.kept.get(owner);
    this.kept.set(owner, {
      draft: EMPTY_DRAFT,
      updatedAt: Date.now(),
      ...previous,
      start: { ...previous?.start, ...choice },
    });

    for (const listener of this.keyed.get(owner) ?? []) listener();
    this.pending.add(owner);
    this.schedule();
    if (choice.folder !== undefined && choice.folder !== previous?.start?.folder) this.emit();
  }

  forget(owner: DraftOwner): void {
    const previous = this.kept.get(owner);

    if (previous === undefined) return;
    this.kept.delete(owner);
    this.changed(owner, persistedDraft(previous.draft), EMPTY_DRAFT.composer);
    this.release(previous.draft, EMPTY_DRAFT);
    this.emit();
  }

  restoreDraft(owner: DraftOwner, kept: KeptDraft): void {
    this.kept.set(owner, kept);
    this.changed(owner, EMPTY_DRAFT.composer, persistedDraft(kept.draft));
    this.emit();
  }

  forgetChat(chat: IdChat): void {
    for (const owner of this.kept.keys()) {
      if (owner === `chat:${chat}` || owner.startsWith(`chat:${chat}:`)) this.forget(owner);
    }
  }

  private release(before: ComposerDraft, after: ComposerDraft): void {
    const still = new Set(images(after).map((image) => image.id));

    this.letGo(images(before).filter((image) => !still.has(image.id)));
  }

  private letGo(gone: readonly ImageAttachment[]): void {
    if (gone.length === 0) return;
    const held = new Set([
      ...[...this.kept.values()].flatMap(({ draft }) => images(draft).map((image) => image.id)),
      ...this.sendingImages.keys(),
    ]);

    for (const image of gone) {
      if (held.has(image.id)) continue;
      this.previews.delete(image.id);
      if (image.previewUrl.startsWith("blob:")) URL.revokeObjectURL(image.previewUrl);
    }
  }

  keepDrafts(open: ReadonlySet<string>): void {
    for (const [owner, kept] of this.kept) {
      if (owner.startsWith("tab:") && !open.has(owner.slice(4)) && !draftHasContent(kept.draft)) {
        this.forget(owner);
      }
    }
  }

  readonly listedDrafts = (): ReadonlyMap<string, ListedDraft> => {
    this.listed ??= new Map(
      [...this.kept].flatMap(([owner, kept]) =>
        owner.startsWith("tab:") && draftHasContent(kept.draft)
          ? [
              [
                owner.slice(4),
                { title: draftTitle(kept.draft), updatedAt: kept.updatedAt, chat: kept.chat },
              ],
            ]
          : [],
      ),
    );

    return this.listed;
  };

  readonly folders = (): ReadonlyMap<string, string | null> => {
    this.inFolders ??= new Map(
      [...this.kept].flatMap(([owner, { start }]) =>
        owner.startsWith("tab:") && start?.folder !== undefined
          ? [[owner.slice(4), start.folder]]
          : [],
      ),
    );

    return this.inFolders;
  };

  private changed(owner: DraftOwner, before: ComposerView, after: ComposerView): void {
    for (const listener of this.keyed.get(owner) ?? []) listener();
    this.pending.add(owner);
    this.schedule();

    for (const attachment of after.attachments) this.keepPreview(attachment);

    if (
      owner.startsWith("tab:") &&
      (before.document.text !== after.document.text || before.attachments !== after.attachments)
    ) {
      clearTimeout(this.publishTimer);
      this.publishTimer = setTimeout(this.emit, FLUSH_DEBOUNCE_MS);
    }
  }

  private keepPreview(attachment: ComposerAttachment): void {
    if (
      attachment.kind !== "image" ||
      this.previews.has(attachment.id) ||
      attachment.upload.size > STORED_IMAGE_LIMIT
    ) {
      return;
    }

    if (attachment.previewUrl.startsWith("data:")) {
      this.previews.set(attachment.id, attachment.previewUrl);

      return;
    }
    this.previews.set(attachment.id, "");

    const reading = (): boolean => this.previews.get(attachment.id) === "";

    void this.readPreview(attachment.previewUrl).then(
      (preview) => {
        if (!reading()) return;
        this.previews.set(attachment.id, preview);

        for (const [owner, kept] of this.kept) {
          if (persistedDraft(kept.draft).attachments.some((held) => held.id === attachment.id)) {
            this.pending.add(owner);
          }
        }
        this.schedule();
      },
      () => {
        if (reading()) this.previews.delete(attachment.id);
      },
    );
  }

  private schedule(): void {
    if (this.storage === undefined) return;
    clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(this.persist, FLUSH_DEBOUNCE_MS);

    if (globalThis.window === undefined) return;
    window.addEventListener("pagehide", this.persist);
    document.addEventListener("visibilitychange", this.persist);
  }

  private readonly emit = (): void => {
    clearTimeout(this.publishTimer);
    this.publishTimer = undefined;
    this.listed = undefined;
    this.inFolders = undefined;

    for (const listener of this.listeners) listener();
  };

  private stored(kept: KeptDraft): StoredDraft | undefined {
    const view = persistedDraft(kept.draft);

    if (!viewHasContent(view)) return undefined;

    return {
      updatedAt: kept.updatedAt,
      document: view.document,
      attachments: view.attachments.map((attachment) => {
        const preview = attachment.kind === "image" ? this.previews.get(attachment.id) : undefined;

        return {
          id: attachment.id,
          name: attachment.name,
          upload: attachment.upload,
          ...(preview === undefined || preview === "" ? {} : { preview }),
        };
      }),
      ...(kept.chat === undefined ? {} : { chat: kept.chat }),
      ...(kept.start === undefined ? {} : { start: kept.start }),
    };
  }

  private restore(): void {
    const storage = this.storage;

    if (storage === undefined) return;
    const index: unknown = readJson(storage, STORAGE_KEY);

    if (!Value.Check(indexSchema, index)) return;

    for (const owner of index.filter(namesDraftOwner)) {
      const kept = this.readStored(storage, owner);

      if (kept !== undefined) this.kept.set(owner, kept);
    }
    this.savedIndex = JSON.stringify(index);
  }

  private readStored(storage: StorageArea, owner: DraftOwner): KeptDraft | undefined {
    const record: unknown = readJson(storage, `${STORAGE_KEY}:${owner}`);

    if (!Value.Check(storedDraftSchema, record)) return undefined;
    const { text, selectionStart, selectionEnd } = record.document;
    const held = this.kept.get(owner)?.draft.composer.attachments ?? [];

    const attachments = record.attachments.map((stored): ComposerAttachment => {
      const known = held.find((attachment) => attachment.id === stored.id);

      if (known !== undefined) return known;

      if (stored.preview === undefined) {
        return { kind: "file", id: stored.id, name: stored.name, upload: stored.upload };
      }
      this.previews.set(stored.id, stored.preview);

      return {
        kind: "image",
        id: stored.id,
        name: stored.name,
        previewUrl: stored.preview,
        upload: stored.upload,
      };
    });

    return {
      draft: {
        composer: {
          document: {
            text,
            selectionStart: Math.min(selectionStart, text.length),
            selectionEnd: Math.min(selectionEnd, text.length),
          },
          attachments,
        },
        edit: undefined,
      },
      updatedAt: record.updatedAt,
      ...(record.chat === undefined ? {} : { chat: record.chat }),
      ...(record.start === undefined ? {} : { start: record.start }),
    };
  }

  /** Takes over what another window stored under `key`. What was typed here since stays. */
  adopt(key: string): void {
    const storage = this.storage;

    if (storage === undefined) return;

    if (key === STORAGE_KEY) {
      this.savedIndex = storage.getItem(key) ?? "";

      return;
    }
    const owner = key.slice(STORAGE_KEY.length + 1);

    if (!key.startsWith(`${STORAGE_KEY}:`) || !namesDraftOwner(owner) || this.pending.has(owner)) {
      return;
    }
    const previous = this.kept.get(owner);
    const stored = this.readStored(storage, owner);
    const before = previous?.draft ?? EMPTY_DRAFT;
    const composer = stored?.draft.composer ?? EMPTY_DRAFT.composer;

    const sameContent =
      composer.document.text === before.composer.document.text &&
      composer.attachments.length === before.composer.attachments.length &&
      composer.attachments.every(({ id }, at) => id === before.composer.attachments[at]?.id);

    if (
      sameContent &&
      (stored === undefined ||
        (stored.chat === previous?.chat &&
          JSON.stringify(stored.start) === JSON.stringify(previous?.start)))
    ) {
      return;
    }
    const draft: ComposerDraft = sameContent ? before : { composer, edit: before.edit };

    if (stored !== undefined) this.kept.set(owner, { ...stored, draft });
    else if (previous !== undefined && draft.edit !== undefined) {
      this.kept.set(owner, { ...previous, draft });
    } else this.kept.delete(owner);

    this.release(before, draft);
    for (const listener of this.keyed.get(owner) ?? []) listener();
    this.emit();
  }

  private flush(): void {
    const storage = this.storage;

    if (storage === undefined) return;

    for (const owner of this.pending) {
      const kept = this.kept.get(owner);
      const record = kept === undefined ? undefined : this.stored(kept);
      const key = `${STORAGE_KEY}:${owner}`;

      guardWrite(() =>
        record === undefined
          ? storage.removeItem(key)
          : storage.setItem(key, JSON.stringify(record)),
      );
    }
    this.pending.clear();

    const index = [...this.kept]
      .filter(([, kept]) => viewHasContent(persistedDraft(kept.draft)))
      .map(([owner]) => owner)
      .toSorted();
    const serialized = JSON.stringify(index);

    if (serialized === this.savedIndex) return;
    guardWrite(() => storage.setItem(STORAGE_KEY, serialized));
    this.savedIndex = serialized;
  }

  readonly persist = (): void => {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;

    if (globalThis.window !== undefined) {
      window.removeEventListener("pagehide", this.persist);
      document.removeEventListener("visibilitychange", this.persist);
    }

    this.flush();
  };
}

export const composerDrafts = new ComposerDrafts(
  globalThis.window === undefined ? undefined : window.localStorage,
);

if (globalThis.window !== undefined) {
  window.addEventListener("storage", (event) => {
    if (event.storageArea === window.localStorage && event.key !== null) {
      composerDrafts.adopt(event.key);
    }
  });
}

export function useComposerDraft(
  owner: DraftOwner,
  drafts: ComposerDrafts = composerDrafts,
): ComposerDraft {
  return useSyncExternalStore(
    (listener) => drafts.subscribeKey(owner, listener),
    () => drafts.get(owner),
  );
}

export function useDraftStart(
  owner: DraftOwner,
  drafts: ComposerDrafts = composerDrafts,
): DraftStart {
  return useSyncExternalStore(
    (listener) => drafts.subscribeKey(owner, listener),
    () => drafts.start(owner),
  );
}

export function useListedDrafts(
  drafts: ComposerDrafts = composerDrafts,
): ReadonlyMap<string, ListedDraft> {
  return useSyncExternalStore(drafts.subscribe, drafts.listedDrafts);
}
