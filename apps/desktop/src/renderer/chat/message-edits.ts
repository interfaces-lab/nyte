import type {
  ComposerAttachment,
  ComposerContent,
  ComposerView,
  UserContent,
  UserEditState,
} from "@nyte-ai/sdk/view";
import type { IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { beginEdit, dismissible } from "@nyte-ai/sdk/view";
import { useEffectEvent, useSyncExternalStore } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { announceDiscarded } from "../composer/discard-toast.ts";
import { composerDrafts } from "../composer/drafts.ts";
import type { DraftOwner } from "../composer/drafts.ts";
import { listenerSet } from "../lib/listener-set.ts";
import { contentPaths } from "./send-edit.ts";

export interface OpenEdit {
  readonly key: string;
  readonly original: UserContent;
  readonly state: UserEditState;
}

const edits = new Map<DraftOwner, OpenEdit>();

const listeners = listenerSet();

export function editOwner(chat: IdChat | undefined, entry: IdEntry): DraftOwner {
  return `chat:${chat ?? ""}:${entry}`;
}

function keptView(state: UserEditState): ComposerView {
  return {
    document: state.document,
    attachments: [
      ...state.kept.map((file): ComposerAttachment => ({
        kind: "file",
        id: file.path,
        name: file.name,
        upload: file,
      })),
      ...state.attachments,
    ],
  };
}

function restoreEdit(owner: DraftOwner, original: UserContent): OpenEdit | undefined {
  const draft = composerDrafts.read(owner);

  if (draft === undefined) return undefined;
  const { document, attachments } = draft.draft.composer;
  const saving = draft.attempt?.starting === true;
  const held = new Set(attachments.map((attachment) => attachment.id));
  const kept = original.files.filter((file) => held.has(file.path));

  return {
    key: crypto.randomUUID(),
    original,
    state: {
      ...beginEdit(original),
      document,
      kept,
      attachments: attachments.filter(({ id }) => !kept.some((file) => file.path === id)),
      model: draft.start?.model,
      thinkingLevel: draft.start?.thinking,
      saving,
    },
  };
}

// WARNING: An edit another window typed in or ended has to show here, or this window saves its older text over it.
composerDrafts.onAdopted((owner) => {
  const open = edits.get(owner);

  if (open === undefined) return;
  const next = restoreEdit(owner, open.original);

  if (next === undefined) edits.delete(owner);
  else {
    const { attachmentReads, attachmentError, error } = open.state;

    edits.set(owner, {
      ...next,
      key: open.key,
      state: { ...next.state, attachmentReads, attachmentError, error },
    });
  }
  listeners.notify();
});

function readEdit(owner: DraftOwner, original: UserContent): OpenEdit | undefined {
  const open = edits.get(owner);

  if (open !== undefined || composerDrafts.isElsewhere(owner)) return open;
  const restored = restoreEdit(owner, original);

  if (restored !== undefined) edits.set(owner, restored);

  return restored;
}

function writeEdit(owner: DraftOwner, edit: OpenEdit | undefined): void {
  if (edit === undefined) edits.delete(owner);
  else edits.set(owner, edit);

  if (edit === undefined || dismissible(edit.state, edit.original)) {
    composerDrafts.forget(owner);
  } else {
    const { model, thinkingLevel: thinking } = edit.state;

    composerDrafts.update(owner, () => ({ composer: keptView(edit.state), edit: undefined }));
    if (model !== undefined) composerDrafts.choose(owner, { model, thinking });
  }
  listeners.notify();
}

export function openEdit(owner: DraftOwner, original: UserContent): void {
  writeEdit(
    owner,
    restoreEdit(owner, original) ?? {
      key: crypto.randomUUID(),
      original,
      state: beginEdit(original),
    },
  );
}

/** The ID to send an edit under, or undefined while another window is sending it. */
export function beginSave(owner: DraftOwner, content: ComposerContent): IdEntry | undefined {
  return composerDrafts.beginSend(owner, { text: content.text, files: contentPaths(content) });
}

export function failSave(owner: DraftOwner): void {
  composerDrafts.failSend(owner);
}

export function patchEdit(
  owner: DraftOwner,
  key: string,
  change: (state: UserEditState) => UserEditState,
): boolean {
  const edit = edits.get(owner);

  if (edit?.key !== key) return false;
  writeEdit(owner, { ...edit, state: change(edit.state) });

  return true;
}

export function closeEdit(owner: DraftOwner): void {
  writeEdit(owner, undefined);
}

export function discardEdit(owner: DraftOwner): void {
  const edit = edits.get(owner);

  if (edit === undefined) return;

  if (dismissible(edit.state, edit.original)) {
    closeEdit(owner);

    return;
  }
  announceDiscarded("Edit discarded", keptView(edit.state), () =>
    writeEdit(owner, {
      ...edit,
      key: crypto.randomUUID(),
      state: { ...edit.state, attachmentReads: 0 },
    }),
  );
  closeEdit(owner);
}

export function useMessageEdit(
  owner: DraftOwner | undefined,
  original: UserContent,
): OpenEdit | undefined {
  const read = (): OpenEdit | undefined =>
    owner === undefined ? undefined : readEdit(owner, original);
  const edit = useSyncExternalStore(listeners.subscribe, read, read);
  const leave = useEffectEvent(() => {
    if (owner !== undefined && edit !== undefined && dismissible(edit.state, edit.original)) {
      closeEdit(owner);
    }
  });

  useMountEffect(() => () => leave());

  return edit;
}
