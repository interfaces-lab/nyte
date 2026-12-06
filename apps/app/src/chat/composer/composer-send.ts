import { followTrace, traced } from "@nyte-ai/sdk";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import type {
  Connection,
  Delivery,
  ReceiptId,
  ReviseOptions,
  ReviseOutcome,
  Session,
  SessionId,
  UserContent,
} from "@nyte-ai/sdk";
import type { ImageContent } from "@nyte-ai/schema/model";
import type { UserMessage } from "@nyte-ai/plugin/client/presentation";
import { admitDraft } from "../../canvas/client-plugins.tsx";
import { errorMessage } from "../../contract/errors.ts";
import {
  CLIENT_COMMANDS,
  COMPACT_COMMAND,
  SIDECHAT_COMMAND,
  TRUST_COMMAND,
} from "../../data/plugins.ts";
import { filesFor } from "../../data/files.ts";
import { selectedWorkspaceId, trustWorkspace } from "../../data/workspaces.ts";
import { chatStore } from "../../data/chat-store.ts";
import type { ComposerSubmission } from "../../panes/composer-document.ts";
import { messageFiles } from "../transcript/message-content.tsx";
import type { MessageFile } from "../transcript/message-content.tsx";
import { askOnTheSide } from "../side-chat/side-chats.ts";
import type { ParsedPluginCommand } from "./plugin-command.ts";
import { refusalMessage } from "../../panes/composer-draft.ts";
import type { SendEnd } from "../../panes/composer-draft.ts";
import type { EditSaved } from "./composer-session.ts";
import { planEdit } from "./composer-plan.ts";
import type {
  ComposerContent,
  DraftCommands,
  MessagePlan,
  SubmissionPlan,
} from "./composer-plan.ts";

export async function uploadComposerContent(content: ComposerContent): Promise<UserContent> {
  const [only, ...rest] = content.parts;

  if (content.images.length === 0 && content.files.length === 0) {
    if (only === undefined) return "";

    if (only.kind === "text" && rest.length === 0) return only.text;
  }

  if (content.images.length === 0) return [...content.parts, ...content.files];
  const files = await filesFor(selectedWorkspaceId());

  const uploaded = await Promise.all(
    content.images.map(async (image, index): Promise<MessageFile> => {
      const bytes = Uint8Array.fromBase64(image.data);

      const blob = await files.upload(
        (async function* () {
          yield bytes;
        })(),
      );

      return { kind: "file", blob, mime: image.mimeType, name: `Image ${String(index + 1)}` };
    }),
  );

  return [...content.parts, ...content.files, ...uploaded];
}

async function admittedDraft(plan: MessagePlan, session: SessionId | null) {
  const content = await uploadComposerContent(plan.content);

  return admitDraft({ content, delivery: plan.delivery, session });
}

export async function startComposerChat(
  connection: Connection,
  chat: Omit<Parameters<Connection["sessions"]["start"]>[0], "content"> & {
    readonly id: SessionId;
  },
  plan: MessagePlan,
): Promise<void> {
  followTrace(chat.id, chat.id);

  await traced("composer.submit", chat.id, { session: chat.id }, async () => {
    const draft = await admittedDraft(plan, null);

    await connection.sessions.start({ ...chat, content: draft.content });
  });
}

type Delivered = Extract<SendEnd, { readonly kind: "sent" | "refused" }>;

interface ComposerEdit {
  readonly sessionId: SessionId;
  readonly submission: ComposerSubmission;
  readonly attachments: readonly { readonly content: ImageContent }[];
  readonly delivery: Delivery;
  readonly message: UserMessage;
  readonly revise: (content: UserContent, options: ReviseOptions) => Promise<ReviseOutcome>;
}

export async function draftCommands(sessionId: SessionId, text: string): Promise<DraftCommands> {
  if (!/^\/\S/.test(text.trim())) return { kind: "loaded", commands: [] };

  return chatStore(sessionId)
    .until(() => true)
    .then(
      (view): DraftCommands => ({
        kind: "loaded",
        commands: [...view.catalog.commands, ...CLIENT_COMMANDS],
      }),
      (cause: unknown): DraftCommands => ({ kind: "failed", reason: errorMessage(cause) }),
    );
}

export async function deliver(
  connection: ClientConnection,
  session: SessionId,
  plan: Extract<SubmissionPlan, { readonly kind: "command" | "message" }>,
  receipt: ReceiptId,
): Promise<{ readonly journaled: boolean; readonly ended: Promise<SendEnd> }> {
  if (plan.kind === "command") {
    const ran = await runCommand(connection.session(session), plan.command).catch(
      (cause: unknown): SendEnd => ({ kind: "refused", message: errorMessage(cause) }),
    );

    return { journaled: false, ended: Promise.resolve(ran) };
  }

  try {
    followTrace(session, receipt);

    const sending = await traced("composer.submit", receipt, { session }, async () => {
      const draft = await admittedDraft(plan, session);

      return connection
        .chat(session)
        .send(draft.content, { id: receipt, delivery: draft.delivery });
    });

    const ended = sending.delivered.then(
      (delivered): SendEnd =>
        delivered.kind === "sent" ? { kind: "sent", note: undefined } : delivered,
      refusedSend,
    );

    return { journaled: true, ended };
  } catch (cause: unknown) {
    return { journaled: false, ended: Promise.resolve(refusedSend(cause)) };
  }
}

function refusedSend(cause: unknown): SendEnd {
  return { kind: "refused", message: refusalMessage(cause) };
}

export async function deliverEdit(input: ComposerEdit): Promise<EditSaved> {
  const plan = planEdit({
    submission: input.submission,
    attachments: input.attachments,
    commands: await draftCommands(input.sessionId, input.submission.text),
    delivery: input.delivery,
    files: messageFiles(input.message.content),
  });

  if (plan.kind !== "message") return plan;

  try {
    const draft = await admittedDraft(plan, input.sessionId);

    return await input.revise(draft.content, { delivery: draft.delivery });
  } catch (cause: unknown) {
    return { kind: "refused", message: `Couldn't update the message: ${errorMessage(cause)}` };
  }
}

export async function compactSession(session: Session, instructions: string): Promise<Delivered> {
  const outcome = await session.compact(instructions === "" ? {} : { instructions });

  switch (outcome.kind) {
    case "started":
      return { kind: "sent", note: undefined };
    case "nothing-to-compact":
      return { kind: "sent", note: "Nothing to compact" };
    case "busy":
      return { kind: "refused", message: "Wait for the current run before compacting." };
    case "provider-managed":
      return { kind: "sent", note: "This agent manages its own context" };
    default: {
      const _exhaustive: never = outcome;

      return _exhaustive;
    }
  }
}

async function runCommand(
  session: Session,
  { name, argument }: ParsedPluginCommand,
): Promise<Delivered> {
  if (name === COMPACT_COMMAND.name) return compactSession(session, argument);

  if (name === SIDECHAT_COMMAND.name) {
    if ((await session.info()).side === true) {
      return { kind: "refused", message: "Side chats can't start side chats." };
    }
    void askOnTheSide(session.id, argument);

    return { kind: "sent", note: undefined };
  }

  if (name === TRUST_COMMAND.name) {
    await trustWorkspace((await session.info()).workspace);

    return {
      kind: "sent",
      note: "Trusted. This folder's skills, plugins and MCP servers load now.",
    };
  }

  const outcome = await session.command(name, argument);

  switch (outcome.kind) {
    case "ran":
      return { kind: "sent", note: outcome.output ?? undefined };
    case "sent":
      return { kind: "sent", note: undefined };
    case "unknown":
      return { kind: "refused", message: `/${name} isn't available in this chat.` };
    case "failed":
      return { kind: "refused", message: outcome.message };
    default: {
      const _exhaustive: never = outcome;

      return _exhaustive;
    }
  }
}
