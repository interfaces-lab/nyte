import { useRef, useState } from "react";
import type { Delivery, HeadName, SessionId, UserContent, WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { chatFor } from "../computers/live.ts";
import { hasAttachments, uploadDraft } from "../media/attachments.ts";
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
  away,
}: {
  session: SessionId;
  head: HeadName | undefined;
  chat: ChatView;
  workspace: WorkspaceId | undefined;
  away: string | undefined;
}): ChatSend {
  const { client, host, newerHost } = useHost();
  const name = head ?? MAIN_HEAD;
  const sending = useRef(false);
  const [failure, setFailure] = useState<{
    readonly session: SessionId;
    readonly head: HeadName;
    readonly message: string;
  }>();
  const describe = (cause: unknown) => describeError(cause, newerHost);

  const fail = (message: string): SendOutcome => {
    setFailure({ session, head: name, message });

    return { kind: "failed", error: message };
  };

  const send = async (content: DraftContent, delivery?: Delivery): Promise<SendOutcome> => {
    if (blank(content) || sending.current) return { kind: "ignored" };

    if (hasAttachments(content) && away !== undefined) {
      return fail(`Attachments need ${host.name}. ${away}`);
    }

    sending.current = true;
    setFailure(undefined);

    const upload = await uploadMessage(client, { session, workspace, content }).catch(
      (cause: unknown) => ({ kind: "failed" as const, error: describe(cause) }),
    );

    if (upload.kind === "failed") {
      sending.current = false;

      return fail(upload.error);
    }

    const journaled = await chatFor(client, session, name)
      .send(upload.message, delivery === undefined ? undefined : { delivery })
      .then(
        (receipt) => ({ kind: "journaled" as const, receipt }),
        (cause: unknown) => ({ kind: "failed" as const, error: describe(cause) }),
      );

    sending.current = false;

    if (journaled.kind === "failed") return fail(journaled.error);

    if (!chat.live) chat.queue(journaled.receipt.id, upload.message, delivery);
    const answer = sendAnswer(journaled.receipt.delivered, describe);

    void answer.then((outcome) => {
      if (outcome.kind === "refused") {
        setFailure({ session, head: name, message: outcome.error });
      }
    });

    return { kind: "taken", answer };
  };

  return {
    send,
    error:
      failure !== undefined && failure.session === session && failure.head === name
        ? failure.message
        : undefined,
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
