import { asId } from "@nyte-ai/schema";
import { SdkError } from "@nyte-ai/sdk";
import type { ModelRef, SessionId, Thinking, WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { describeHostError } from "../computers/connection.ts";
import { uploadDraft } from "../media/attachments.ts";
import type { DraftPart } from "../media/attachments.ts";
import { decodeSaved, encodeSaved } from "../store/saved.ts";
import type { KeyValue, Saved } from "../store/saved.ts";
import {
  dropTranscripts,
  saveTranscript,
  startingTranscript,
  unsentMessage,
} from "../store/transcripts.ts";

/** The host store key of the new chats waiting for the host to start them. */
export const WAITING_STARTS_KEY = "starts";

const PREVIEW_LENGTH = 60;

const NAME_LENGTH = 48;

const MAIN = asId<"head">("main");

export interface StartRequest {
  readonly project: WorkspaceId;
  readonly content: readonly DraftPart[];
  readonly model: ModelRef | undefined;
  readonly thinking: Thinking | undefined;
}

/**
 * A new chat in the send journal, as its chat screen shows it until the host starts it. `refused`
 * holds why, once the host has refused it, until the person goes back to New Agent.
 */
export interface WaitingStart {
  readonly session: string;
  readonly preview: string;
  readonly refused?: string;
}

/**
 * How a start ended: the host `started` the chat or `refused` it, or the connection closed or was
 * refused with the start still `queued` in the send journal, for the next connection to send.
 */
export type StartOutcome =
  | { readonly kind: "started"; readonly session: SessionId }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "queued" };

const awaited = new Set<string>();

/**
 * Puts a new chat in the SDK's journal, which keeps it until the host has it, across a quit, and
 * replays it under the same session id. It resolves once the journal holds the start, with the
 * chat's id and how the start ends. Photos and files upload first, so they need the host. The
 * chat is saved on this iPhone as it stands, its first message unsent, so its screen can open at
 * once rather than once the host answers.
 */
export async function queueStart(
  client: HostClient,
  storage: KeyValue,
  request: StartRequest,
): Promise<{ readonly session: SessionId; readonly ended: Promise<StartOutcome> }> {
  const session = asId<"session">(crypto.randomUUID());
  const content = await uploadDraft(client.workspace(request.project), request.content);
  const preview = startPreview(request.content);
  const at = Date.now();
  awaited.add(session);

  saveTranscript(storage, session, MAIN, {
    savedAt: at,
    value: startingTranscript(unsentMessage({ id: session, content, at, delivery: undefined })),
  });

  setWaitingStarts(storage, [...readWaitingStarts(storage), { session, preview }]);

  const started = client.sessions.start({
    id: session,
    workspace: request.project,
    name: chatName(request.content),
    configuration: { model: request.model, thinking: request.thinking },
    content,
  });

  const ended = started.then(
    (): StartOutcome => {
      dropWaitingStart(storage, session);

      return { kind: "started", session };
    },
    (cause: unknown) => startFailure(client, storage, session, cause),
  );

  return { session, ended: ended.finally(() => awaited.delete(session)) };
}

function startFailure(
  client: HostClient,
  storage: KeyValue,
  session: SessionId,
  cause: unknown,
): StartOutcome {
  const link = client.link.snapshot().kind;

  if (link === "refused" || link === "closed") return { kind: "queued" };

  const message =
    !(cause instanceof SdkError) || (cause.code !== "unknown" && cause.code !== "invalid")
      ? describeHostError(cause, false)
      : cause.code === "unknown"
        ? "This project is no longer on the host."
        : cause.message;

  dropTranscripts(storage, session);
  setWaitingStarts(
    storage,
    readWaitingStarts(storage).map((start) =>
      start.session === session ? { ...start, refused: message } : start,
    ),
  );

  return { kind: "refused", message };
}

/** Forgets a start the host refused, once the person has gone back to New Agent with its draft. */
export function dismissRefusedStart(storage: KeyValue, session: string): void {
  dropWaitingStart(storage, session);
}

/** The waiting starts as `text` holds them, oldest first. */
export function parseWaitingStarts(text: string | undefined): readonly WaitingStart[] {
  const saved = decodeSaved(text, (value) =>
    Array.isArray(value) ? value.filter(waitingStart) : undefined,
  );

  return saved?.value ?? [];
}

/**
 * Drops the waiting starts no call in this process is still waiting on, once the host answers. The
 * journal replays them as the link opens, and each shows up in the Inbox when the host has it.
 */
export function forgetReplayedStarts(storage: KeyValue): void {
  const waiting = readWaitingStarts(storage);
  const kept = waiting.filter((start) => awaited.has(start.session));

  if (kept.length < waiting.length) setWaitingStarts(storage, kept);
}

function startPreview(content: readonly DraftPart[]): string {
  const line = firstLine(content);

  if (line === "") return attachmentPreview(content);

  return line.length > PREVIEW_LENGTH ? `${line.slice(0, PREVIEW_LENGTH - 1)}…` : line;
}

function attachmentPreview(content: readonly DraftPart[]): string {
  const file = content.find((part) => part.kind === "file");

  if (file !== undefined) return file.name;

  return content.some((part) => part.kind === "image") ? "Photo" : "Message";
}

function chatName(content: readonly DraftPart[]): string {
  const line = firstLine(content).slice(0, NAME_LENGTH);

  return line === "" ? "New conversation" : line;
}

function firstLine(content: readonly DraftPart[]): string {
  const first = content[0];

  return (first?.kind === "text" ? first.text : "").trim().split("\n", 1)[0] ?? "";
}

function readWaitingStarts(storage: KeyValue): readonly WaitingStart[] {
  return parseWaitingStarts(storage.getString(WAITING_STARTS_KEY));
}

function dropWaitingStart(storage: KeyValue, session: string): void {
  setWaitingStarts(
    storage,
    readWaitingStarts(storage).filter((start) => start.session !== session),
  );
}

function setWaitingStarts(storage: KeyValue, starts: readonly WaitingStart[]): void {
  if (starts.length === 0) {
    storage.remove(WAITING_STARTS_KEY);

    return;
  }

  const saved: Saved<readonly WaitingStart[]> = { savedAt: Date.now(), value: starts };
  storage.set(WAITING_STARTS_KEY, encodeSaved(saved));
}

function waitingStart(value: unknown): value is WaitingStart {
  return (
    typeof value === "object" &&
    value !== null &&
    "session" in value &&
    typeof value.session === "string" &&
    "preview" in value &&
    typeof value.preview === "string" &&
    (!("refused" in value) || typeof value.refused === "string")
  );
}
