import { useEffect, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { CommandInfo, Delivery, SessionId } from "@nyte-ai/sdk";
import { clearedDraft, returnedDraft } from "../answers/send-answer.ts";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { MAX_ATTACHMENTS } from "../media/attachment-limits.ts";
import type { DraftPart } from "../media/attachments.ts";
import { discardAttachment } from "../media/files-picker.ts";
import { fileParts } from "../media/staged-files.ts";
import type { StagedFile } from "../media/staged-files.ts";
import { commentParts, photoParts } from "../media/staged-photos.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import { parseCommandLine } from "./completions.ts";
import type { CommandLine } from "./completions.ts";
import type { ComposerAction } from "./composer-state.ts";
import type { ComposerTarget, NewTarget, SessionTarget } from "./composer-target.ts";
import type { FilesUpdate, PhotosUpdate } from "./drafts.ts";
import { queueStart } from "./start-journal.ts";
import { openStartingChat } from "./waiting-starts.tsx";

interface Submitted {
  readonly text: string;
  readonly photos: readonly StagedPhoto[];
  readonly files: readonly StagedFile[];
  readonly content: readonly DraftPart[];
  readonly setDraft: Dispatch<SetStateAction<string>>;
  readonly updatePhotos: (next: PhotosUpdate) => void;
  readonly updateFiles: (next: FilesUpdate) => void;
}

/**
 * Sends the draft: runs a slash command, sends into the chat, or starts a chat from New Agent.
 * Each hands the message to the send journal, which keeps it while the host is away. The draft
 * clears once the journal holds it, keeping anything typed after it meanwhile, and comes back if
 * the host refuses it. A start opens its chat as soon as the journal holds it, without waiting
 * for the host; a refused start puts its draft back in New Agent. This app's copy of a
 * sent file is deleted once the host has answered, since a refused message needs it again.
 */
export function useSubmit({
  target,
  draft,
  photos,
  files,
  commands,
  delivery,
  dispatch,
  setDraft,
  updatePhotos,
  updateFiles,
}: {
  target: ComposerTarget;
  draft: string;
  photos: readonly StagedPhoto[];
  files: readonly StagedFile[];
  commands: readonly CommandInfo[];
  delivery: Delivery;
  dispatch: (action: ComposerAction) => void;
  setDraft: Dispatch<SetStateAction<string>>;
  updatePhotos: (next: PhotosUpdate) => void;
  updateFiles: (next: FilesUpdate) => void;
}): () => void {
  const { client, store, newerHost } = useHost();
  const inFlight = useRef(new Set<string>());
  const activeKey = target.kind === "session" ? `session:${target.sessionId}` : "new";
  const currentKey = useRef(activeKey);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tracks the active chat target across async send settlements
  useEffect(() => {
    currentKey.current = activeKey;
  }, [activeKey]);

  const dispatchIfCurrent = (submittedKey: string, action: ComposerAction) => {
    if (currentKey.current === submittedKey) dispatch(action);
  };

  const clear = (submitted: Submitted) => {
    submitted.setDraft((current) => clearedDraft(current, submitted.text));
    const sent = new Set(submitted.photos.map((photo) => photo.id));
    submitted.updatePhotos((current) => current.filter((photo) => !sent.has(photo.id)));
    const sentFiles = new Set(submitted.files.map((file) => file.id));
    submitted.updateFiles((current) => current.filter((file) => !sentFiles.has(file.id)));
  };

  const discard = (submitted: Submitted) => {
    for (const file of submitted.files) discardAttachment(file.uri);
  };

  const giveBack = (submitted: Submitted) => {
    haptic("error");
    submitted.setDraft((current) => returnedDraft(current, submitted.text));
    let keptPhotoCount = 0;
    submitted.updatePhotos((current) => {
      const next = [...current, ...submitted.photos].slice(0, MAX_ATTACHMENTS);
      keptPhotoCount = next.length;

      return next;
    });
    submitted.updateFiles((current) => {
      const fileRoom = Math.max(0, MAX_ATTACHMENTS - keptPhotoCount);

      return [...current, ...submitted.files].slice(0, fileRoom);
    });
  };

  const runCommand = async (session: SessionId, line: CommandLine, submittedKey: string) => {
    const outcome = await client.session(session).command(line.name, line.argument);

    switch (outcome.kind) {
      case "ran":
        dispatchIfCurrent(submittedKey, { kind: "settle" });

        if (outcome.output !== null && outcome.output !== undefined) {
          dispatchIfCurrent(submittedKey, { kind: "notice", text: outcome.output });
        }

        return "ran";
      case "sent":
        dispatchIfCurrent(submittedKey, { kind: "settle" });

        return "ran";
      case "unknown":
        return "unknown";
      case "failed":
        haptic("error");
        dispatchIfCurrent(submittedKey, { kind: "fail", text: outcome.message });

        return "failed";
      default: {
        const exhaustive: never = outcome;

        return exhaustive;
      }
    }
  };

  const sendInChat = async (session: SessionTarget, submitted: Submitted, submittedKey: string) => {
    const attached = submitted.photos.length + submitted.files.length;
    const line = attached === 0 ? parseCommandLine(submitted.text, commands) : undefined;
    const ran =
      line === undefined ? "unknown" : await runCommand(session.sessionId, line, submittedKey);

    if (ran === "failed") return;

    if (ran === "ran") {
      clear(submitted);

      return;
    }

    const outcome = await session.onSend(submitted.content, session.running ? delivery : undefined);

    dispatchIfCurrent(submittedKey, { kind: "settle" });

    if (outcome.kind === "failed") haptic("error");

    if (outcome.kind !== "taken") return;
    clear(submitted);
    void outcome.answer.then((answer) => {
      if (answer.kind === "refused") giveBack(submitted);
      else discard(submitted);
    });
  };

  const startChat = async (start: NewTarget, submitted: Submitted, submittedKey: string) => {
    const project = start.projects.kind === "ready" ? start.projects.chosen : undefined;

    if (project === undefined) {
      dispatchIfCurrent(submittedKey, { kind: "fail", text: "Choose a project first." });

      return;
    }

    const queued = await queueStart(client, store.records, {
      project: project.id,
      content: submitted.content,
      model: start.model,
      thinking: start.thinking,
    });

    dispatchIfCurrent(submittedKey, { kind: "settle" });
    clear(submitted);
    void openStartingChat(queued.session, start.opens);
    void queued.ended.then((outcome) => {
      if (outcome.kind !== "refused") {
        discard(submitted);

        return;
      }

      giveBack(submitted);
      toast.error("Couldn't start the agent", outcome.message);
    });
  };

  return () => {
    const submittedKey = activeKey;
    if (inFlight.current.has(submittedKey)) return;
    const text = draft.trim();

    if (text === "" && photos.length === 0 && files.length === 0) return;
    inFlight.current.add(submittedKey);

    const submitted: Submitted = {
      text: draft,
      photos,
      files,
      setDraft,
      updatePhotos,
      updateFiles,
      content: [
        ...(text === "" ? [] : [{ kind: "text" as const, text }]),
        ...photoParts(photos),
        ...fileParts(files),
        ...commentParts(photos),
      ],
    };

    dispatch({ kind: "submit" });
    haptic(target.kind === "session" && target.running ? "medium" : "light");

    const sent =
      target.kind === "session"
        ? sendInChat(target, submitted, submittedKey)
        : startChat(target, submitted, submittedKey);

    void sent
      .catch((cause: unknown) => {
        haptic("error");
        dispatchIfCurrent(submittedKey, {
          kind: "fail",
          text: describeHostError(cause, newerHost),
        });
      })
      .finally(() => {
        inFlight.current.delete(submittedKey);
      });
  };
}
