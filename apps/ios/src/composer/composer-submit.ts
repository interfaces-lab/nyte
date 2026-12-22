import { useRef } from "react";
import { KeyboardController } from "react-native-keyboard-controller";
import { randomUUID } from "expo-crypto";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ExtensionsListed, IdChat, StoreDelivery } from "@nyte-ai/sdk/server";
import { editEndedNotice, editSave, parseSlashCommand, sendDelivery } from "@nyte-ai/sdk/view";
import type { TextEdit } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { discardAttachment } from "../media/files-picker.ts";
import type { StagedFile } from "../media/staged-files.ts";
import { stagedMessage } from "../media/staged-message.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import { openInInbox } from "../inbox/inbox-tab-navigation.ts";
import { haptic } from "../ui/haptics.ts";
import type { ComposerAction } from "./composer-state.ts";
import type { ChatTarget, ComposerTarget, NewTarget } from "./composer-target.ts";
import { clearStartChoice, closeTextEdit } from "./drafts.ts";
import type { FilesUpdate, PhotosUpdate } from "./drafts.ts";

interface Submitted {
  readonly draft: string;
  readonly photos: readonly StagedPhoto[];
  readonly files: readonly StagedFile[];
}

/**
 * Sends the draft through the connection's outbox, which keeps it, files and all, until the server
 * takes it, across drops and relaunches: into the chat, or into a new chat New Agent starts, which
 * opens at once. A slash command runs on the server instead, and a message open for editing saves:
 * a sent one through the outbox as a new branch, a queued one with `inbox.edit`. Those two need the
 * server now, so they say why not while it is away.
 *
 * The returned function sends. Its optional delivery, `steer` or `queue`, overrides the person's
 * saved choice for a message sent into a chat while a run goes.
 */
export function useSubmit({
  target,
  draft,
  photos,
  files,
  edit,
  commands,
  delivery,
  away,
  dispatch,
  setDraft,
  setEdit,
  updatePhotos,
  updateFiles,
}: {
  target: ComposerTarget;
  draft: string;
  photos: readonly StagedPhoto[];
  files: readonly StagedFile[];
  edit: TextEdit | undefined;
  commands: readonly ExtensionsListed[];
  delivery: StoreDelivery;
  /** Why the server can't act now, or undefined while it can. */
  away: string | undefined;
  dispatch: (action: ComposerAction) => void;
  setDraft: (text: string) => void;
  setEdit: (edit: TextEdit | undefined) => void;
  updatePhotos: (next: PhotosUpdate) => void;
  updateFiles: (next: FilesUpdate) => void;
}): (how?: StoreDelivery) => void {
  const { connection, store } = useHost();
  const inFlight = useRef(new Set<string>());

  const clearStaged = (submitted: Submitted) => {
    const photoIds = new Set(submitted.photos.map((photo) => photo.id));
    const fileIds = new Set(submitted.files.map((file) => file.id));
    updatePhotos((current) => current.filter((photo) => !photoIds.has(photo.id)));
    updateFiles((current) => current.filter((file) => !fileIds.has(file.id)));
  };

  const queue = (
    submitted: Submitted,
    text: string,
    send: (message: ReturnType<typeof stagedMessage>) => void,
  ) => {
    const message = stagedMessage({ text, photos: submitted.photos, files: submitted.files });
    send(message);
    for (const uri of message.unsent) discardAttachment(uri);
    clearStaged(submitted);
  };

  const sendInChat = (chat: ChatTarget, submitted: Submitted, how: StoreDelivery | undefined) => {
    queue(submitted, submitted.draft.trim(), (message) =>
      connection.outbox.send({
        chat: chat.chat,
        text: message.text,
        ...(message.files.length === 0 ? {} : { files: message.files }),
        ...optionalDelivery(sendDelivery(chat.running, how ?? delivery)),
      }),
    );
    setDraft("");
    chat.onSent();
  };

  const startChat = (start: NewTarget, submitted: Submitted) => {
    const project = start.projects.kind === "ready" ? start.projects.chosen : undefined;

    if (project === undefined) {
      dispatch({ kind: "fail", text: "Choose a folder first." });

      return;
    }

    const chat: IdChat = `chat_${randomUUID()}`;
    queue(submitted, submitted.draft.trim(), (message) =>
      connection.outbox.send({
        chat,
        text: message.text,
        ...(message.files.length === 0 ? {} : { files: message.files }),
        create: {
          folder: project.path,
          ...(start.model === undefined ? {} : { model: start.model }),
          ...(start.thinking === undefined ? {} : { thinking: start.thinking }),
        },
      }),
    );
    if (start.model !== undefined) {
      void connection
        .call("models.set_default", {
          model: start.model,
          ...(start.thinking === undefined ? {} : { thinking: start.thinking }),
        })
        .catch(() => undefined);
    }
    setDraft("");
    clearStartChoice(store.records);
    void openStartedChat(chat);
  };

  const runCommand = async (
    chat: ChatTarget,
    command: { readonly name: string; readonly argument: string },
  ) => {
    const ran = await connection.call("commands.run", {
      chat: chat.chat,
      id: `entry_${randomUUID()}`,
      name: command.name,
      ...(command.argument === "" ? {} : { text: command.argument }),
    });

    setDraft("");
    dispatch({ kind: "settle" });

    if (ran.notice !== undefined && ran.notice !== "") {
      dispatch({ kind: "notice", text: ran.notice });
    }

    if (ran.sent === true) chat.onSent();
  };

  const saveEdit = async (chat: ChatTarget, open: TextEdit, submitted: Submitted) => {
    const save = editSave(open, submitted.photos.length + submitted.files.length);

    switch (save.kind) {
      case "busy":
        return;
      case "empty":
        dispatch({ kind: "fail", text: "A message needs some text or a file." });

        return;
      case "sent":
        queue(submitted, save.text, (message) =>
          connection.outbox.edit({
            chat: chat.chat,
            entry: save.entry,
            text: message.text,
            files: [
              ...save.files.map((file) => ({ kind: "uploaded" as const, file })),
              ...message.files,
            ],
          }),
        );
        setEdit(undefined);
        dispatch({ kind: "settle" });
        chat.onSent();

        return;
      case "queued":
        break;
      default: {
        const exhaustive: never = save;

        return exhaustive;
      }
    }

    if (away !== undefined) {
      haptic("error");
      dispatch({ kind: "fail", text: away });

      return;
    }

    setEdit({ ...open, saving: true });

    try {
      await connection.call("inbox.edit", {
        chat: chat.chat,
        item: save.item,
        text: save.text,
        files: [...save.files],
      });
      setEdit(undefined);
      dispatch({ kind: "settle" });
    } catch (cause: unknown) {
      haptic("error");
      const ended = editEndedNotice(cause instanceof ServerError ? cause.code : undefined);

      if (ended === undefined) {
        setEdit({ ...open, saving: false });
        dispatch({ kind: "fail", text: describeError(cause) });

        return;
      }

      closeTextEdit(store.records, chat.chat);
      dispatch({ kind: "fail", text: ended });
    }
  };

  const submitInChat = async (
    chat: ChatTarget,
    submitted: Submitted,
    how: StoreDelivery | undefined,
  ) => {
    if (edit !== undefined) {
      await saveEdit(chat, edit, submitted);

      return;
    }

    const attached = submitted.photos.length + submitted.files.length;
    const command = attached === 0 ? parseSlashCommand(submitted.draft, commands) : undefined;

    if (command === undefined) {
      sendInChat(chat, submitted, how);
      dispatch({ kind: "settle" });

      return;
    }

    if (away !== undefined) {
      haptic("error");
      dispatch({ kind: "fail", text: away });

      return;
    }

    await runCommand(chat, command);
  };

  return (how) => {
    const key = target.kind === "chat" ? target.chat : "new";

    if (inFlight.current.has(key)) return;
    const submitted: Submitted = { draft: edit?.text ?? draft, photos, files };

    if (
      edit === undefined &&
      submitted.draft.trim() === "" &&
      photos.length === 0 &&
      files.length === 0
    ) {
      return;
    }

    inFlight.current.add(key);
    dispatch({ kind: "submit" });
    haptic(target.kind === "chat" && target.running ? "medium" : "light");

    const sent: Promise<void> =
      target.kind === "chat"
        ? submitInChat(target, submitted, how)
        : Promise.resolve().then(() => {
            startChat(target, submitted);
            dispatch({ kind: "settle" });
          });

    void sent
      .catch((cause: unknown) => {
        haptic("error");
        dispatch({ kind: "fail", text: describeError(cause) });
      })
      .finally(() => {
        inFlight.current.delete(key);
      });
  };
}

function optionalDelivery(delivery: StoreDelivery | undefined): { delivery?: StoreDelivery } {
  return delivery === undefined ? {} : { delivery };
}

const DISMISS_RACE_MS = 280;

async function openStartedChat(chat: IdChat): Promise<void> {
  if (KeyboardController.isVisible()) {
    await Promise.race([
      KeyboardController.dismiss({ animated: false }).catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, DISMISS_RACE_MS)),
    ]);
  }
  openInInbox({ pathname: "/chat/[id]", params: { id: chat, from: "new" } });
}
