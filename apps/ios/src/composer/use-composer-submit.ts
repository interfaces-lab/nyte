import { useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { CommandInfo, Delivery, ModelRef, SessionId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { describeHostError } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { MAX_ATTACHMENTS } from "../media/attachments.ts";
import type { DraftContent, DraftPart, StagedImage } from "../media/attachments.ts";
import { resolveAttachment } from "../media/annotations.ts";
import { parseCommandLine } from "./completions.ts";
import type { CommandLine } from "./completions.ts";
import type { ComposerTarget, SessionTarget } from "./composer-target.ts";
import { returnedDraft } from "../answers/send-answer.ts";
import { haptic } from "../ui/haptics.ts";
import type { ThinkingLevel } from "./thinking.ts";
import { queueStart } from "./workspace-start.ts";
import { useOpenStartedChat } from "./workspace-start.tsx";
import type { RegistryFolders } from "./workspace-start.tsx";

function buildContent(draft: string, images: readonly StagedImage[]): DraftPart[] {
  const text = draft.trim();

  return [
    ...(text === "" ? [] : [{ kind: "text" as const, text }]),
    ...images.map((image) => resolveAttachment(image).image.image),
    ...images.flatMap((image) => {
      const { note } = resolveAttachment(image);

      return note === undefined ? [] : [{ kind: "text" as const, text: note }];
    }),
  ];
}

export function useComposerSubmit({
  client,
  target,
  folders,
  draft,
  setDraft,
  attachments,
  commands,
  delivery,
  start,
  setStarting,
  onBusyChange,
  reportError,
}: {
  client: HostClient;
  target: ComposerTarget;
  folders: RegistryFolders;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  attachments: {
    images: readonly StagedImage[];
    restore: (restored: readonly StagedImage[]) => void;
    withdraw: (submitted: readonly StagedImage[]) => void;
    release: (submitted: readonly StagedImage[]) => void;
  };
  commands: readonly CommandInfo[];
  delivery: Delivery;
  start: { model: ModelRef | undefined; thinking: ThinkingLevel | undefined };
  setStarting: (starting: boolean) => void;
  onBusyChange: ((busy: boolean) => void) | undefined;
  reportError: (message: string | undefined) => void;
}) {
  const { host, newerHost, store } = useHost();
  const status = useHostStatus().status;
  const openStarted = useOpenStartedChat();
  const [notice, setNotice] = useState<string>();
  const submissionActive = useRef(false);
  const { images } = attachments;

  const clearSubmitted = (submitted: string, submittedImages: readonly StagedImage[]) => {
    reportError(undefined);
    setDraft((current) => (current === submitted ? "" : current));
    attachments.withdraw(submittedImages);
  };

  const restoreSubmitted = (submitted: string, submittedImages: readonly StagedImage[]) => {
    setDraft((current) => returnedDraft(current, submitted));
    attachments.restore(submittedImages);
  };

  const runCommand = async (
    sessionId: SessionId,
    line: CommandLine,
  ): Promise<"ran" | "unknown" | "failed"> => {
    const outcome = await client.session(sessionId).command(line.name, line.argument);

    switch (outcome.kind) {
      case "ran":
        setNotice(outcome.output ?? undefined);

        return "ran";
      case "sent":
        return "ran";
      case "unknown":
        return "unknown";
      case "failed":
        haptic("error");
        reportError(outcome.message);

        return "failed";
      default: {
        const exhaustive: never = outcome;

        return exhaustive;
      }
    }
  };

  const sendInSession = async (
    session: SessionTarget,
    submitted: string,
    submittedImages: readonly StagedImage[],
    content: DraftContent,
    line: CommandLine | undefined,
  ) => {
    const ran = line === undefined ? "unknown" : await runCommand(session.sessionId, line);

    if (ran === "failed") return;

    if (ran === "ran") {
      clearSubmitted(submitted, submittedImages);
      attachments.release(submittedImages);

      return;
    }

    const outcome = await session.onSend(content, session.running ? delivery : undefined);

    if (outcome.kind === "failed") haptic("error");

    if (outcome.kind !== "taken") return;
    clearSubmitted(submitted, submittedImages);
    void outcome.answer.then((answer) => {
      if (answer.kind !== "refused") {
        attachments.release(submittedImages);

        return;
      }

      haptic("error");
      restoreSubmitted(submitted, submittedImages);
    });
  };

  const startConversation = async (
    submitted: string,
    submittedImages: readonly StagedImage[],
    content: DraftPart[],
  ) => {
    setStarting(true);
    onBusyChange?.(true);
    const folder = folders.kind === "ready" ? folders.selected : undefined;
    const away = hostUnavailableReason(status, host.name);

    if (folder === undefined) {
      reportError(
        folders.kind === "ready" ? "Choose a folder first." : "Folders are still loading.",
      );

      return;
    }

    if (submittedImages.length > 0 && away !== undefined) {
      reportError(`Photos need ${host.name}. ${away}`);

      return;
    }

    const typed = submitted.trim().split("\n")[0]?.slice(0, 48) ?? "";

    const queued = await queueStart(client, store.records, {
      workspace: folder.id,
      name: typed === "" ? "New conversation" : typed,
      content,
      model: start.model,
      thinking: start.thinking,
    });

    clearSubmitted(submitted, submittedImages);
    attachments.release(submittedImages);

    void queued.ended.then((outcome) => {
      if (outcome.kind === "started") openStarted(outcome.session);

      if (outcome.kind !== "refused") return;
      haptic("error");
      setDraft((current) => returnedDraft(current, submitted));
      reportError(outcome.message);
    });
  };

  const submit = () => {
    if (submissionActive.current) return;

    if (images.length > MAX_ATTACHMENTS) {
      reportError("Remove a photo first.");

      return;
    }

    submissionActive.current = true;
    const submitted = draft;
    const submittedImages = images;
    const content = buildContent(draft, images);
    const line = images.length === 0 ? parseCommandLine(draft, commands) : undefined;
    setNotice(undefined);
    reportError(undefined);
    haptic(target.kind === "session" && target.running ? "medium" : "light");

    const submission =
      target.kind === "session"
        ? sendInSession(target, submitted, submittedImages, content, line)
        : startConversation(submitted, submittedImages, content);

    void submission
      .catch((cause: unknown) => {
        haptic("error");
        reportError(describeHostError(cause, newerHost));
      })
      .finally(() => {
        submissionActive.current = false;
        setStarting(false);

        if (target.kind === "new") onBusyChange?.(false);
      });
  };

  return { notice, submit };
}
