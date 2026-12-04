import { asId } from "@nyte-ai/schema";
import { SdkError } from "@nyte-ai/sdk";
import type { ModelRef, SessionId, WorkspaceInfo } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { describeHostError } from "../computers/connection.ts";
import { uploadDraft } from "../media/attachments.ts";
import type { DraftPart } from "../media/attachments.ts";
import { decodeSaved, encodeSaved } from "../store/saved.ts";
import type { KeyValue, Saved } from "../store/saved.ts";
import type { ThinkingLevel } from "./thinking.ts";

/** The host store key of the folder New Agent starts in. */
export const FOLDER_KEY = "folder";

/** The host store key of the new chats waiting for the host to start them. */
export const WAITING_STARTS_KEY = "starts";

export function selectedFolder(
  rows: readonly WorkspaceInfo[],
  chosenId: string | undefined,
): WorkspaceInfo | undefined {
  const ready = rows.filter((row) => row.availability.kind === "available");
  const chosen = ready.find((row) => row.id === chosenId);

  if (chosen !== undefined) return chosen;

  return ready.length === 1 ? ready[0] : undefined;
}

export interface StartRequest {
  readonly workspace: WorkspaceInfo["id"];
  readonly name: string;
  readonly content: readonly DraftPart[];
  readonly model: ModelRef | undefined;
  readonly thinking: ThinkingLevel | undefined;
}

/** A new chat in the send journal, as New Agent shows it until the host starts it. */
export interface WaitingStart {
  readonly session: string;
  readonly preview: string;
}

/**
 * How a start ended: the host `started` the chat or `refused` it, or the connection closed or was
 * refused with the start still `queued` in the send journal, for the next connection to send.
 */
export type StartOutcome =
  | { readonly kind: "started"; readonly session: SessionId }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "queued" };

const starting = new Set<string>();

/**
 * Puts a new chat in the SDK's journal, which keeps it until the host has it, across a quit, and
 * replays it under the same session id. It resolves once the journal holds the start, with how
 * the start ends. Photos upload first, so they need the host.
 */
export async function queueStart(
  client: HostClient,
  storage: KeyValue,
  request: StartRequest,
): Promise<{ readonly ended: Promise<StartOutcome> }> {
  const session = asId<"session">(crypto.randomUUID());
  const content = await uploadDraft(client.workspace(request.workspace), request.content);
  starting.add(session);
  setWaitingStarts(storage, [
    ...readWaitingStarts(storage),
    { session, preview: startPreview(request.content) },
  ]);

  const started = client.sessions.start({
    id: session,
    workspace: request.workspace,
    name: request.name,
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

  return { ended: ended.finally(() => starting.delete(session)) };
}

function startFailure(
  client: HostClient,
  storage: KeyValue,
  session: SessionId,
  cause: unknown,
): StartOutcome {
  const link = client.link.snapshot().kind;

  if (link === "refused" || link === "closed") return { kind: "queued" };
  dropWaitingStart(storage, session);

  if (!(cause instanceof SdkError) || (cause.code !== "unknown" && cause.code !== "invalid")) {
    return { kind: "refused", message: describeHostError(cause, false) };
  }

  return {
    kind: "refused",
    message: cause.code === "unknown" ? "This folder is no longer on the host." : cause.message,
  };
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
  const kept = waiting.filter((start) => starting.has(start.session));

  if (kept.length < waiting.length) setWaitingStarts(storage, kept);
}

export function startPreview(content: readonly DraftPart[]): string {
  const first = content[0];
  const line = (first?.kind === "text" ? first.text : "").trim().split("\n", 1)[0] ?? "";

  if (line !== "") return line.length > 60 ? `${line.slice(0, 59)}…` : line;

  return content.some((part) => part.kind === "image") ? "Photo" : "Message";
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
    typeof value.preview === "string"
  );
}
