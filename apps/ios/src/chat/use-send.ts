import { useState } from "react";
import { SdkError } from "@nyte-ai/sdk";
import type { Delivery, HeadName, SessionId, UserContent, WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { describeHostError } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { chatFor } from "../computers/live.ts";
import { uploadDraft } from "../media/attachments.ts";
import type { DraftContent } from "../media/attachments.ts";
import { sendAnswer } from "../answers/send-answer.ts";
import type { SendAnswer } from "../answers/send-answer.ts";
import { MAIN_HEAD } from "./use-chat-view.ts";
import type { ChatView } from "./use-chat-view.ts";

export type SendOutcome =
  | { kind: "taken"; answer: Promise<SendAnswer> }
  | { kind: "failed"; error: string }
  | { kind: "ignored" };

export interface ChatSend {
  readonly send: (content: DraftContent, delivery?: Delivery) => Promise<SendOutcome>;
  readonly error: string | undefined;
}

/**
 * Sends to a chat's head through the SDK's send journal, which holds a message until the host
 * has it. Text queues while the host is away; photos need the host to upload.
 */
export function useSend({
  session,
  head,
  chat,
  workspace,
}: {
  session: SessionId;
  head: HeadName | undefined;
  chat: ChatView;
  workspace: WorkspaceId | undefined;
}): ChatSend {
  const { client, host, newerHost } = useHost();
  const status = useHostStatus(chat.fresh).status;
  const away = hostUnavailableReason(status, host.name);
  const name = head ?? MAIN_HEAD;
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{ readonly head: HeadName; readonly message: string }>();
  const describe = (cause: unknown) => describeSendError(cause, newerHost);

  const fail = (message: string): SendOutcome => {
    setFailure({ head: name, message });

    return { kind: "failed", error: message };
  };

  const send = async (content: DraftContent, delivery?: Delivery): Promise<SendOutcome> => {
    if (blank(content) || sending) return { kind: "ignored" };

    const photos = typeof content !== "string" && content.some((part) => part.kind === "image");

    if (photos && away !== undefined) return fail(`Photos need ${host.name}. ${away}`);

    setSending(true);
    setFailure(undefined);
    const upload = await uploadMessage(client, { session, workspace, content }).catch(
      (cause: unknown) => ({ kind: "failed" as const, error: describe(cause) }),
    );
    setSending(false);

    if (upload.kind === "failed") return fail(upload.error);

    const journaled = await chatFor(client, session, name)
      .send(upload.message, delivery === undefined ? undefined : { delivery })
      .then(
        (receipt) => ({ kind: "journaled" as const, receipt }),
        (cause: unknown) => ({ kind: "failed" as const, error: describe(cause) }),
      );

    if (journaled.kind === "failed") return fail(journaled.error);

    if (!chat.live) chat.queue(journaled.receipt.id, upload.message, delivery);
    const answer = sendAnswer(journaled.receipt.delivered, describe);

    void answer.then((outcome) => {
      if (outcome.kind === "refused") setFailure({ head: name, message: outcome.error });
    });

    return { kind: "taken", answer };
  };

  return {
    send,
    error: failure !== undefined && failure.head === name ? failure.message : undefined,
  };
}

function blank(content: DraftContent): boolean {
  if (typeof content === "string") return content.trim() === "";

  return !content.some((part) => (part.kind === "text" ? part.text.trim() !== "" : true));
}

async function uploadMessage(
  client: HostClient,
  {
    session,
    workspace,
    content,
  }: { session: SessionId; workspace: WorkspaceId | undefined; content: DraftContent },
): Promise<{ kind: "uploaded"; message: UserContent }> {
  if (typeof content === "string") return { kind: "uploaded", message: content };

  const text = content.flatMap((part) => (part.kind === "text" ? [part] : []));

  if (text.length === content.length) return { kind: "uploaded", message: text };
  const folder = workspace ?? (await client.session(session).info()).workspace;

  return { kind: "uploaded", message: await uploadDraft(client.workspace(folder), content) };
}

function describeSendError(cause: unknown, newerHost: boolean): string {
  return cause instanceof Error && !(cause instanceof SdkError)
    ? cause.message
    : describeHostError(cause, newerHost);
}
