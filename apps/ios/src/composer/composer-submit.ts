import { useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { CommandInfo, Delivery, SessionId } from "@nyte-ai/sdk";
import { returnedDraft } from "../answers/send-answer.ts";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { MAX_ATTACHMENTS } from "../media/attachments.ts";
import type { DraftPart } from "../media/attachments.ts";
import { photoParts } from "../media/staged-photos.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import { haptic } from "../ui/haptics.ts";
import { parseCommandLine } from "./completions.ts";
import type { CommandLine } from "./completions.ts";
import type { ComposerAction } from "./composer-state.ts";
import type { ComposerTarget, NewTarget, SessionTarget } from "./composer-target.ts";
import type { PhotosUpdate } from "./drafts.ts";
import { queueStart } from "./start-journal.ts";
import { useOpenStartedChat } from "./waiting-starts.tsx";

interface Submitted {
  readonly text: string;
  readonly photos: readonly StagedPhoto[];
  readonly content: readonly DraftPart[];
}

/**
 * Sends the draft: runs a slash command, sends into the chat, or starts a chat from New Agent.
 * Each hands the message to the send journal, which keeps it while the host is away. The draft
 * clears once the journal holds it, and comes back if the host refuses it.
 */
export function useSubmit({
  target,
  draft,
  photos,
  commands,
  delivery,
  dispatch,
  setDraft,
  updatePhotos,
}: {
  target: ComposerTarget;
  draft: string;
  photos: readonly StagedPhoto[];
  commands: readonly CommandInfo[];
  delivery: Delivery;
  dispatch: (action: ComposerAction) => void;
  setDraft: Dispatch<SetStateAction<string>>;
  updatePhotos: (next: PhotosUpdate) => void;
}): () => void {
  const { client, store, newerHost } = useHost();
  const openStarted = useOpenStartedChat();
  const inFlight = useRef(false);

  const clear = (submitted: Submitted) => {
    setDraft((current) => (current === submitted.text ? "" : current));
    const sent = new Set(submitted.photos.map((photo) => photo.id));
    updatePhotos((current) => current.filter((photo) => !sent.has(photo.id)));
  };

  const giveBack = (submitted: Submitted) => {
    haptic("error");
    setDraft((current) => returnedDraft(current, submitted.text));
    updatePhotos((current) => [...submitted.photos, ...current].slice(0, MAX_ATTACHMENTS));
  };

  const runCommand = async (session: SessionId, line: CommandLine) => {
    const outcome = await client.session(session).command(line.name, line.argument);

    switch (outcome.kind) {
      case "ran":
        dispatch({ kind: "settle" });

        if (outcome.output !== null && outcome.output !== undefined) {
          dispatch({ kind: "notice", text: outcome.output });
        }

        return "ran";
      case "sent":
        dispatch({ kind: "settle" });

        return "ran";
      case "unknown":
        return "unknown";
      case "failed":
        haptic("error");
        dispatch({ kind: "fail", text: outcome.message });

        return "failed";
      default: {
        const exhaustive: never = outcome;

        return exhaustive;
      }
    }
  };

  const sendInChat = async (session: SessionTarget, submitted: Submitted) => {
    const line = submitted.photos.length === 0 ? parseCommandLine(draft, commands) : undefined;
    const ran = line === undefined ? "unknown" : await runCommand(session.sessionId, line);

    if (ran === "failed") return;

    if (ran === "ran") {
      clear(submitted);

      return;
    }

    const outcome = await session.onSend(submitted.content, session.running ? delivery : undefined);

    dispatch({ kind: "settle" });

    if (outcome.kind === "failed") haptic("error");

    if (outcome.kind !== "taken") return;
    clear(submitted);
    void outcome.answer.then((answer) => {
      if (answer.kind === "refused") giveBack(submitted);
    });
  };

  const startChat = async (start: NewTarget, submitted: Submitted) => {
    const project = start.projects.kind === "ready" ? start.projects.chosen : undefined;

    if (project === undefined) {
      dispatch({ kind: "fail", text: "Choose a project first." });

      return;
    }

    const queued = await queueStart(client, store.records, {
      project: project.id,
      content: submitted.content,
      model: start.model,
      thinking: start.thinking,
    });

    dispatch({ kind: "settle" });
    clear(submitted);
    void queued.ended.then((outcome) => {
      if (outcome.kind === "started") openStarted(outcome.session);

      if (outcome.kind !== "refused") return;
      giveBack(submitted);
      dispatch({ kind: "fail", text: outcome.message });
    });
  };

  return () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const text = draft.trim();

    const submitted: Submitted = {
      text: draft,
      photos,
      content: [...(text === "" ? [] : [{ kind: "text" as const, text }]), ...photoParts(photos)],
    };

    dispatch({ kind: "submit" });
    haptic(target.kind === "session" && target.running ? "medium" : "light");

    const sent =
      target.kind === "session" ? sendInChat(target, submitted) : startChat(target, submitted);

    void sent
      .catch((cause: unknown) => {
        haptic("error");
        dispatch({ kind: "fail", text: describeHostError(cause, newerHost) });
      })
      .finally(() => {
        inFlight.current = false;
      });
  };
}
