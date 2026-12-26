import type {
  ChatsWithdrawn,
  IdChat,
  IdEntry,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { Value } from "typebox/value";
import { useSyncExternalStore } from "react";
import type { ComposerAttachment, ComposerSubmitPayload } from "./composer.tsx";
import { draftChatId, draftMessageId } from "./draft-ids.ts";
import { draftTitle, images, sameContent, viewHasContent } from "./draft-views.ts";
import type { ImageAttachment } from "./draft-views.ts";
import { keepSentView, sameMessage, sentView } from "./sent-views.ts";
import type { DraftSent, SentContent } from "./sent-views.ts";
import { joinDraftWindows } from "./draft-windows.ts";
import type { DraftWindows } from "./draft-windows.ts";
import {
  guardWrite,
  readBlobPreview,
  readJson,
  storedDraftSchema,
  storedEditsSchema,
} from "./stored-drafts.ts";
import type { StorageArea, StoredDraft, StoredEdits, StoredView } from "./stored-drafts.ts";
import {
  EMPTY_DRAFT,
  changedEdit,
  joinViews,
  nextDraft,
  persistedDraft,
  takenBack,
  textView,
} from "@nyte-ai/sdk/view";
import type { ComposerDraft, ComposerView } from "@nyte-ai/sdk/view";

const DRAFT_KEY = "nyte.desktop.drafts.v1:";

const EDITS_KEY = "nyte.desktop.queued-edits.v1:";

const MESSAGE_EDIT_MARK = ":entry_";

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

/** How sending a draft goes, in this window or another. A failure is the window's own. */
export interface DraftAttempt {
  readonly starting: boolean;
  readonly failure?:
    | {
        readonly cause: string;
        readonly payload: ComposerSubmitPayload;
        readonly sent: ComposerView;
      }
    | undefined;
}

export const NO_ATTEMPT: DraftAttempt = { starting: false };

const SENT_ELSEWHERE: DraftAttempt = { starting: true };

export interface KeptDraft {
  readonly draft: ComposerDraft;
  readonly updatedAt: number;
  readonly chat?: IdChat;
  readonly start?: DraftStart;
  readonly attempt?: DraftAttempt;
  readonly sent?: DraftSent | undefined;
  /** The window that is sending the draft. */
  readonly starting?: string | undefined;
  /** The edits of queued messages and the messages taken back that this draft has taken in, and the edits that ended without. */
  readonly ended?: readonly string[] | undefined;
}

export interface ListedDraft {
  readonly title: string;
  readonly updatedAt: number;
  readonly chat?: IdChat;
}

function namesDraftOwner(value: string): value is DraftOwner {
  return value.startsWith("chat:") || value.startsWith("tab:");
}

function holdsText(owner: DraftOwner, draft: ComposerDraft): boolean {
  return owner.includes(MESSAGE_EDIT_MARK) || viewHasContent(draft.composer);
}

export function draftHasContent(draft: ComposerDraft): boolean {
  return viewHasContent(persistedDraft(draft)) || draft.edit !== undefined;
}

function attemptIn(starting: string | undefined): DraftAttempt {
  return starting === undefined ? NO_ATTEMPT : SENT_ELSEWHERE;
}

function sameChoices(stored: KeptDraft, previous: KeptDraft | undefined): boolean {
  const choices = (kept: KeptDraft | undefined): string =>
    JSON.stringify([kept?.chat, kept?.start, kept?.sent, kept?.starting, kept?.ended]);

  return choices(stored) === choices(previous);
}

export class ComposerDrafts {
  private readonly kept = new Map<DraftOwner, KeptDraft>();
  private readonly keyed = new Map<DraftOwner, Set<() => void>>();
  private readonly listeners = new Set<() => void>();
  private readonly previews = new Map<string, string>();
  private readonly sendingImages = new Map<string, number>();
  private readonly pending = new Set<DraftOwner>();
  private readonly lastReadAt = new Map<DraftOwner, number>();
  private readonly storage: StorageArea | undefined;
  private readonly readPreview: (url: string) => Promise<string>;
  private readonly windows: DraftWindows;
  private readonly watched = new Set<string>();
  private readonly gone = new Set<string>();
  private readonly elsewhere = new Set<DraftOwner>();
  private readonly adopters = new Set<(owner: DraftOwner) => void>();
  private readonly takenFrom = new Set<string>();
  private readonly editIds = new Map<DraftOwner, string>();
  private readonly droppedIds = new Set<IdEntry>();
  private savedEdits: StoredEdits = [];
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private publishTimer: ReturnType<typeof setTimeout> | undefined;
  private listed: ReadonlyMap<string, ListedDraft> | undefined;
  private inFolders: ReadonlyMap<string, string | null> | undefined;

  constructor(
    storage?: StorageArea,
    options: {
      readonly readPreview?: (url: string) => Promise<string>;
      readonly windows?: DraftWindows;
    } = {},
  ) {
    this.storage = storage;
    this.windows = options.windows ?? joinDraftWindows(undefined);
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
    this.elsewhere.delete(owner);
    const typed = !sameContent(draft.composer, before.composer);
    const back = typed ? sentView(draft.composer) : undefined;
    const emptied = !viewHasContent(draft.composer);
    const edit = draft.edit === undefined ? this.editIds.get(owner) : undefined;

    if (emptied && previous?.sent !== undefined) this.droppedIds.add(previous.sent.id);
    if (edit !== undefined) this.editIds.delete(owner);
    this.kept.set(owner, {
      ...previous,
      draft,
      updatedAt: typed
        ? Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
        : (previous?.updatedAt ?? 0),
      ended: edit === undefined ? previous?.ended : [...(previous?.ended ?? []), edit],
      sent: emptied ? undefined : (back?.sent ?? previous?.sent),
      ...(back?.chat === undefined ? {} : { chat: back.chat }),
    });
    if (draft.composer !== before.composer) this.pending.add(owner);
    this.changed(owner, persistedDraft(before), persistedDraft(draft));
    this.release(before, draft);

    return draft;
  }

  /** Puts messages a stop took back in the draft, each once, and says whether the draft is kept. */
  takeBack(owner: DraftOwner, messages: readonly ChatsWithdrawn[]): boolean {
    this.catchUp(owner);
    const had = this.kept.get(owner)?.ended ?? [];
    const fresh = messages.filter(({ id }) => !had.includes(id));
    const sent = this.kept.get(owner)?.sent;
    const holds = this.get(owner).composer.document.text.trim() === sent?.text;
    const back = takenBack(fresh.filter(({ id }) => !holds || id !== sent?.id));

    for (const { id } of messages) this.dropId(owner, id);

    if (back !== undefined) {
      const view: ComposerView = {
        ...textView(back.text),
        attachments: back.files.map((upload) => ({
          kind: "file",
          id: crypto.randomUUID(),
          name: upload.name,
          upload,
        })),
      };
      this.update(owner, (draft) => nextDraft(draft, { kind: "unsent", view }));
    }
    if (fresh.length > 0) {
      this.addEnded(
        owner,
        fresh.map(({ id }) => id),
      );
    }
    this.persist();

    return this.storage === undefined || !this.pending.has(owner);
  }

  private addEnded(owner: DraftOwner, ids: readonly string[]): void {
    const kept = this.kept.get(owner);

    if (kept === undefined) return;
    this.kept.set(owner, { ...kept, ended: [...(kept.ended ?? []), ...ids] });
  }

  claimChat(owner: DraftOwner): IdChat {
    this.catchUp(owner);
    const previous = this.kept.get(owner);

    if (previous?.chat !== undefined) return previous.chat;
    const chat = draftChatId(owner, previous?.updatedAt);
    this.kept.set(owner, { draft: EMPTY_DRAFT, updatedAt: 0, ...previous, chat });
    this.pending.add(owner);
    this.persist();
    this.emit();

    return chat;
  }

  /**
   * The ID to send the draft under, the same in every window that has it, so it is sent once. A
   * draft that comes back unsent has the ID it went out with.
   */
  messageId(owner: DraftOwner, content: SentContent): IdEntry {
    const kept = this.kept.get(owner);
    const sent: DraftSent = sameMessage(kept?.sent, content)
      ? kept.sent
      : { id: draftMessageId(owner, kept?.updatedAt, content), ...content };

    if (kept !== undefined) keepSentView(kept.draft.composer, { sent, chat: kept.chat });

    return sent.id;
  }

  /** Has the draft go out as a new message, since the server took this one out of the chat. */
  dropId(owner: DraftOwner, id: IdEntry): void {
    const kept = this.kept.get(owner);

    if (kept?.sent?.id !== id) return;
    this.droppedIds.add(id);
    this.kept.set(owner, { ...kept, sent: undefined });
    this.pending.add(owner);
    this.schedule();
  }

  /**
   * Starts sending what a draft holds, and answers with the ID to send it under. Undefined while
   * another window is sending the draft.
   */
  beginSend(
    owner: DraftOwner,
    { text, files }: SentContent,
    failure?: DraftAttempt["failure"],
  ): IdEntry | undefined {
    this.catchUp(owner);
    const previous = this.kept.get(owner);

    if (previous?.starting !== undefined && previous.starting !== this.windows.id) return undefined;
    const sent: DraftSent = { id: this.messageId(owner, { text, files }), text, files };

    this.kept.set(owner, {
      draft: EMPTY_DRAFT,
      updatedAt: 0,
      ...previous,
      sent,
      starting: this.windows.id,
    });
    this.setAttempt(owner, { starting: true, failure });
    this.pending.add(owner);
    this.persist();

    return sent.id;
  }

  failSend(owner: DraftOwner, failure?: DraftAttempt["failure"]): void {
    const previous = this.kept.get(owner);

    if (previous === undefined) return;
    this.kept.set(owner, { ...previous, starting: undefined });
    this.setAttempt(owner, { starting: false, failure });
    this.pending.add(owner);
    this.persist();
  }

  start(owner: DraftOwner): DraftStart {
    return this.kept.get(owner)?.start ?? NO_START;
  }

  attempt(owner: DraftOwner): DraftAttempt {
    return this.kept.get(owner)?.attempt ?? NO_ATTEMPT;
  }

  setAttempt(owner: DraftOwner, attempt: DraftAttempt): void {
    const previous = this.kept.get(owner);

    if (previous === undefined || previous.attempt === attempt) return;
    this.kept.set(owner, { ...previous, attempt });

    for (const listener of this.keyed.get(owner) ?? []) listener();
  }

  choose(owner: DraftOwner, choice: DraftStart): void {
    const previous = this.kept.get(owner);
    this.kept.set(owner, {
      draft: EMPTY_DRAFT,
      updatedAt: 0,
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
    this.elsewhere.delete(owner);
    this.editIds.delete(owner);
    this.pending.add(owner);
    this.changed(owner, persistedDraft(previous.draft), EMPTY_DRAFT.composer);
    this.release(previous.draft, EMPTY_DRAFT);
    this.emit();
  }

  restoreDraft(owner: DraftOwner, kept: KeptDraft): void {
    this.kept.set(owner, kept);
    this.pending.add(owner);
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

  private storedView(view: ComposerView): StoredView {
    return {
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
    };
  }

  private stored(
    owner: DraftOwner,
    kept: KeptDraft,
    there: KeptDraft | undefined,
  ): StoredDraft | undefined {
    const view = kept.draft.composer;

    if (!holdsText(owner, kept.draft)) return undefined;
    const chat = kept.chat ?? there?.chat;
    const known = there?.sent !== undefined && this.droppedIds.has(there.sent.id);
    const sent = kept.sent ?? (known ? undefined : there?.sent);
    const starting = kept.starting === this.windows.id ? kept.starting : there?.starting;

    return {
      updatedAt: kept.updatedAt,
      ...this.storedView(view),
      ...(chat === undefined ? {} : { chat }),
      ...(kept.start === undefined ? {} : { start: kept.start }),
      ...(sent === undefined ? {} : { sent: { ...sent, files: [...sent.files] } }),
      ...(starting === undefined ? {} : { starting }),
      ...(kept.ended === undefined ? {} : { ended: [...kept.ended] }),
    };
  }

  // WARNING: The drafts are listed by their keys. A list kept under a key of its own loses drafts, since two windows write it at once.
  private restore(): void {
    const storage = this.storage;

    if (storage === undefined) return;
    const keys = Array.from({ length: storage.length }, (_, at) => storage.key(at) ?? "");

    for (const key of keys) {
      if (key.startsWith(EDITS_KEY)) this.watch(key.slice(EDITS_KEY.length));
      const owner = key.startsWith(DRAFT_KEY) ? key.slice(DRAFT_KEY.length) : "";

      if (!namesDraftOwner(owner)) continue;
      const kept = this.readStored(storage, owner);

      if (kept === undefined) continue;
      this.lastReadAt.set(owner, kept.updatedAt);
      this.kept.set(owner, { ...kept, attempt: attemptIn(kept.starting) });
    }
  }

  private readView(record: StoredView, held: readonly ComposerAttachment[]): ComposerView {
    const { text, selectionStart, selectionEnd } = record.document;

    return {
      document: {
        text,
        selectionStart: Math.min(selectionStart, text.length),
        selectionEnd: Math.min(selectionEnd, text.length),
      },
      attachments: record.attachments.map((stored): ComposerAttachment => {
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
      }),
    };
  }

  private readStored(storage: StorageArea, owner: DraftOwner): KeptDraft | undefined {
    const record: unknown = readJson(storage, `${DRAFT_KEY}${owner}`);

    if (!Value.Check(storedDraftSchema, record)) return undefined;
    const { document, attachments, starting: by, ...rest } = record;
    const held = this.kept.get(owner)?.draft.composer.attachments ?? [];
    const starting = by === this.windows.id || this.gone.has(by ?? "") ? undefined : by;

    if (starting !== undefined) this.watch(starting);

    return {
      ...rest,
      starting,
      draft: { composer: this.readView({ document, attachments }, held), edit: undefined },
    };
  }

  private watch(id: string): void {
    if (id === this.windows.id || this.watched.has(id)) return;
    this.watched.add(id);
    this.windows.whenGone(id, () => {
      this.gone.add(id);
      this.takeEdits(id);

      for (const [owner, kept] of this.kept) {
        if (kept.starting === id) this.failSend(owner);
      }
      this.persist();
    });
  }

  private takeEdits(id: string): void {
    const left: unknown =
      this.storage === undefined ? undefined : readJson(this.storage, `${EDITS_KEY}${id}`);

    this.takenFrom.add(id);

    if (!Value.Check(storedEditsSchema, left)) return;

    for (const { id: edit, owner, view, item, kept: files } of left) {
      if (!namesDraftOwner(owner)) continue;
      this.catchUp(owner);

      if (this.kept.get(owner)?.ended?.includes(edit) === true) continue;
      const open = this.get(owner);

      if (
        open.edit === undefined ||
        (open.edit.item.id === item.id && changedEdit(open) === undefined)
      ) {
        this.editIds.set(owner, edit);
        this.update(owner, (draft) => ({
          ...draft,
          edit: {
            item,
            view: this.readView(view, []),
            kept: (item.files ?? []).filter((file) => files.includes(file.path)),
            saving: false,
          },
        }));
        continue;
      }

      if (this.editIds.get(owner) === edit) continue;
      this.update(owner, (draft) => ({
        ...draft,
        composer: joinViews(draft.composer, this.readView(view, draft.composer.attachments)),
      }));
      this.addEnded(owner, [edit]);
    }
    this.emit();
  }

  /** Whether the draft is one another window began, and this one hasn't touched. */
  isElsewhere(owner: DraftOwner): boolean {
    return this.elsewhere.has(owner);
  }

  /** Hears each draft another window changed. */
  onAdopted(listener: (owner: DraftOwner) => void): () => void {
    this.adopters.add(listener);

    return () => this.adopters.delete(listener);
  }

  // WARNING: A window that holds no text may remove only the version it read. Comparing times alone loses what another window typed.
  private yields(owner: DraftOwner, there: KeptDraft | undefined): boolean {
    if (there === undefined) return false;
    const mine = this.kept.get(owner);

    return mine !== undefined && holdsText(owner, mine.draft)
      ? there.updatedAt > mine.updatedAt
      : there.updatedAt !== this.lastReadAt.get(owner);
  }

  private catchUp(owner: DraftOwner): void {
    this.adopt(`${DRAFT_KEY}${owner}`);
  }

  /** Takes over what another window stored under `key`, unless this one was typed in since. */
  adopt(key: string): void {
    const storage = this.storage;

    if (storage === undefined) return;

    if (key.startsWith(EDITS_KEY)) {
      this.watch(key.slice(EDITS_KEY.length));

      return;
    }
    const owner = key.slice(DRAFT_KEY.length);

    if (!key.startsWith(DRAFT_KEY) || !namesDraftOwner(owner)) return;
    const previous = this.kept.get(owner);
    const stored = this.readStored(storage, owner);
    const newer = this.yields(owner, stored);
    const older =
      stored !== undefined &&
      previous !== undefined &&
      holdsText(owner, previous.draft) &&
      stored.updatedAt < previous.updatedAt;

    if (stored === undefined) this.lastReadAt.delete(owner);
    else this.lastReadAt.set(owner, stored.updatedAt);

    if (older) {
      this.pending.add(owner);
      this.schedule();
    }

    if (this.pending.has(owner) && !newer) {
      if (previous === undefined || stored === undefined) return;
      this.kept.set(owner, {
        ...previous,
        chat: stored.chat ?? previous.chat,
        sent: stored.sent ?? previous.sent,
        ...this.startingIn(previous, stored.starting),
      });
      for (const listener of this.keyed.get(owner) ?? []) listener();
      for (const listener of this.adopters) listener(owner);

      return;
    }
    this.pending.delete(owner);

    if (stored === undefined && previous === undefined) return;
    const before = previous?.draft ?? EMPTY_DRAFT;
    const composer = stored?.draft.composer ?? EMPTY_DRAFT.composer;

    const same = sameContent(composer, before.composer);

    const nothingNew =
      stored === undefined
        ? previous === undefined || !holdsText(owner, before)
        : previous !== undefined && sameChoices(stored, previous);

    if (same && nothingNew) return;
    const draft: ComposerDraft = same ? before : { composer, edit: before.edit };

    if (stored !== undefined) {
      if (previous === undefined) this.elsewhere.add(owner);
      this.kept.set(owner, {
        ...previous,
        ...stored,
        draft,
        ended: stored.ended,
        sent: stored.sent,
        ...this.startingIn(previous, stored.starting),
      });
    } else {
      this.elsewhere.delete(owner);

      if (previous !== undefined && draft.edit !== undefined) {
        this.kept.set(owner, { draft, updatedAt: previous.updatedAt });
      } else {
        this.kept.delete(owner);
      }
    }

    this.release(before, draft);
    for (const listener of this.keyed.get(owner) ?? []) listener();
    for (const listener of this.adopters) listener(owner);
    this.emit();
  }

  private startingIn(
    previous: KeptDraft | undefined,
    there: string | undefined,
  ): Pick<KeptDraft, "attempt" | "starting"> {
    if (previous?.starting === this.windows.id) {
      return { starting: previous.starting, attempt: previous.attempt };
    }

    return {
      starting: there,
      attempt:
        there === undefined && previous?.starting === undefined
          ? previous?.attempt
          : attemptIn(there),
    };
  }

  readonly persist = (): void => {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;

    if (globalThis.window !== undefined) {
      window.removeEventListener("pagehide", this.persist);
      document.removeEventListener("visibilitychange", this.persist);
    }

    const storage = this.storage;

    if (storage === undefined) return;

    const changed = [...this.pending];

    for (const owner of changed) {
      const key = `${DRAFT_KEY}${owner}`;
      const there = this.readStored(storage, owner);

      if (this.yields(owner, there)) this.adopt(key);
      // WARNING: A newer text that was taken over is written back too, since its record can still say this window sends.
      const kept = this.kept.get(owner);
      const record = kept === undefined ? undefined : this.stored(owner, kept, there);

      const saved = guardWrite(() =>
        record === undefined
          ? storage.removeItem(key)
          : storage.setItem(key, JSON.stringify(record)),
      );

      if (!saved) {
        this.pending.add(owner);
        continue;
      }
      this.pending.delete(owner);
      if (record === undefined) this.lastReadAt.delete(owner);
      else this.lastReadAt.set(owner, record.updatedAt);
    }

    if (!this.flushEdits(storage) || this.pending.size > 0) return;
    for (const id of this.takenFrom) storage.removeItem(`${EDITS_KEY}${id}`);
    this.takenFrom.clear();
  };

  private flushEdits(storage: StorageArea): boolean {
    const open = [...this.kept].flatMap(([owner, { draft }]): StoredEdits => {
      const view = changedEdit(draft);

      if (draft.edit === undefined || view === undefined) return [];
      const { item, kept } = draft.edit;
      const id = this.editIds.get(owner) ?? crypto.randomUUID();
      this.editIds.set(owner, id);

      return [
        {
          id,
          owner,
          view: this.storedView(view),
          item: {
            id: item.id,
            delivery: item.delivery,
            text: item.text,
            ...(item.files === undefined ? {} : { files: [...item.files] }),
          },
          kept: kept.map((file) => file.path),
        },
      ];
    });
    const endedUnsaved = this.savedEdits.filter(
      ({ id, owner }) =>
        namesDraftOwner(owner) && this.pending.has(owner) && !open.some((edit) => edit.id === id),
    );
    const edits = [...open, ...endedUnsaved];

    if (JSON.stringify(edits) === JSON.stringify(this.savedEdits)) return true;
    const key = `${EDITS_KEY}${this.windows.id}`;

    const saved = guardWrite(() =>
      edits.length === 0 ? storage.removeItem(key) : storage.setItem(key, JSON.stringify(edits)),
    );

    if (saved) this.savedEdits = edits;

    return saved;
  }
}

export const composerDrafts = new ComposerDrafts(
  globalThis.window === undefined ? undefined : window.localStorage,
  { windows: joinDraftWindows(globalThis.navigator?.locks) },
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

export function useDraftAttempt(
  owner: DraftOwner,
  drafts: ComposerDrafts = composerDrafts,
): DraftAttempt {
  return useSyncExternalStore(
    (listener) => drafts.subscribeKey(owner, listener),
    () => drafts.attempt(owner),
  );
}

export function useListedDrafts(
  drafts: ComposerDrafts = composerDrafts,
): ReadonlyMap<string, ListedDraft> {
  return useSyncExternalStore(drafts.subscribe, drafts.listedDrafts);
}
