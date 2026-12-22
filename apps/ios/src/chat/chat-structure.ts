import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ChatsCard,
  ChatsChatHeader,
  ChatsRetry,
  ChatsRow,
  ChatsRunView,
  ChatsWaiting,
  IdChat,
  StoreFile,
  StoreItem,
  StoreSequence,
} from "@nyte-ai/sdk/server";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";

/**
 * The parts of the open chat that stay the same while a reply streams in. The header, dock,
 * composer, model chip, asks and footer read this instead of the full chat, so a streamed token
 * re-renders only the transcript.
 */
export interface ChatStructure {
  readonly id: IdChat;
  readonly connection: Connection;
  /** Whether there is a snapshot to draw, from the feed or kept from the last visit. */
  readonly hasSnapshot: boolean;
  /** Why the chat's `turns.watch` failed, or undefined while it hasn't. */
  readonly feedError: string | undefined;
  /** What the snapshot says of the chat: its title, folder, model, parent and tools. */
  readonly header: ChatsChatHeader | undefined;
  /** The chat's row in `chats.watch`, while the list holds it: pin, unread and status. */
  readonly row: ChatsRow | undefined;
  /** The title to show, from the header or else the row. */
  readonly title: string;
  readonly folder: string | undefined;
  /** The chat whose agent started this one, or undefined in a chat the person owns. */
  readonly parent: { readonly id: IdChat; readonly name: string } | undefined;
  /** The last sequence the person has read. Replies and steps past it are unread. */
  readonly readThrough: StoreSequence | undefined;
  /** When the last shown turn was created, as an ISO timestamp. */
  readonly lastTurnCreatedAt: string | undefined;
  /** The last of the shown runs, active or not. */
  readonly latestRun: ChatsRunView | undefined;
  /** The run that goes now, if one does. Read from the live feed only. */
  readonly activeRun: ChatsRunView | undefined;
  /** Whether the run behind the last turn is still going. */
  readonly latestTurnWorking: boolean;
  /** The files the last turn's run changed, once that run has stopped. */
  readonly latestTurnChanges: ChatsCard | undefined;
  /** The messages queued for the agent. Read from the live feed only. */
  readonly liveInbox: readonly StoreItem[] | undefined;
  /**
   * The outbox holds a message that creates this chat: New Agent started it here, and the server
   * may not have it yet.
   */
  readonly started: boolean;
  readonly host: { readonly status: HostStatus; readonly copy: StatusCopy };
  /** Why the server can't act now, or undefined while it can. */
  readonly away: string | undefined;
  /** Whether what shows is current with the server. */
  readonly fresh: boolean;
}

function sameStringList(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameHeader(a: ChatsChatHeader | undefined, b: ChatsChatHeader | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.folder === b.folder &&
    a.thinking === b.thinking &&
    a.held === b.held &&
    a.archived === b.archived &&
    a.context === b.context &&
    a.model?.provider === b.model?.provider &&
    a.model?.id === b.model?.id &&
    a.parent?.chat === b.parent?.chat &&
    a.parent?.run === b.parent?.run &&
    a.parent?.call === b.parent?.call &&
    a.parent?.background === b.parent?.background &&
    sameStringList(a.tools, b.tools)
  );
}

function sameWaiting(a: ChatsWaiting | undefined, b: ChatsWaiting | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return a.on === b.on && a.chat === b.chat && a.title === b.title;
}

/** Whether two retry notices match on attempt, deadline and reason. */
export function sameRetry(a: ChatsRetry | undefined, b: ChatsRetry | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return a.attempt === b.attempt && a.until === b.until && a.reason === b.reason;
}

function sameChangesCard(a: ChatsCard | undefined, b: ChatsCard | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (
    a.added !== b.added ||
    a.removed !== b.removed ||
    a.more !== b.more ||
    a.before !== b.before ||
    a.after !== b.after ||
    a.files.length !== b.files.length
  ) {
    return false;
  }
  for (let i = 0; i < a.files.length; i += 1) {
    const fa = a.files[i];
    const fb = b.files[i];
    if (fa === fb) continue;
    if (
      fa === undefined ||
      fb === undefined ||
      fa.path !== fb.path ||
      fa.added !== fb.added ||
      fa.removed !== fb.removed
    ) {
      return false;
    }
  }
  return true;
}

function sameRun(a: ChatsRunView | undefined, b: ChatsRunView | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.error === b.error &&
    a.failure === b.failure &&
    a.created_at === b.created_at &&
    a.ended_at === b.ended_at &&
    a.before === b.before &&
    a.after === b.after &&
    a.resets_at === b.resets_at &&
    a.partial === b.partial &&
    sameWaiting(a.waiting, b.waiting) &&
    sameRetry(a.retry, b.retry) &&
    sameChangesCard(a.changes, b.changes)
  );
}

/** Whether two file lists hold the same files in the same order, by path, name, type and size. */
export function sameFiles(
  a: readonly StoreFile[] | undefined,
  b: readonly StoreFile[] | undefined,
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const fa = a[i];
    const fb = b[i];
    if (fa === fb) continue;
    if (
      fa === undefined ||
      fb === undefined ||
      fa.path !== fb.path ||
      fa.name !== fb.name ||
      fa.mime !== fb.mime ||
      fa.size !== fb.size
    ) {
      return false;
    }
  }
  return true;
}

function sameInbox(
  a: readonly StoreItem[] | undefined,
  b: readonly StoreItem[] | undefined,
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ia = a[i];
    const ib = b[i];
    if (ia === ib) continue;
    if (
      ia === undefined ||
      ib === undefined ||
      ia.id !== ib.id ||
      ia.delivery !== ib.delivery ||
      ia.text !== ib.text ||
      ia.clipped !== ib.clipped ||
      ia.from !== ib.from ||
      ia.end !== ib.end ||
      ia.job?.id !== ib.job?.id ||
      !sameFiles(ia.files, ib.files)
    ) {
      return false;
    }
  }
  return true;
}

function sameHostStatus(a: HostStatus, b: HostStatus): boolean {
  if (a === b) return true;
  switch (a.kind) {
    case "live":
    case "syncing":
    case "offline":
      return b.kind === a.kind;
    case "connecting":
      return b.kind === "connecting" && a.shown === b.shown;
    case "away":
      return b.kind === "away" && a.phase === b.phase;
    case "blocked":
      return b.kind === "blocked" && a.reason === b.reason;
    default: {
      const exhaustive: never = a;
      return exhaustive;
    }
  }
}

function sameStatusCopy(a: StatusCopy, b: StatusCopy): boolean {
  if (a === b) return true;
  return (
    a.shown === b.shown &&
    a.title === b.title &&
    a.headline === b.headline &&
    a.label === b.label &&
    a.detail === b.detail &&
    a.glyph === b.glyph
  );
}

/**
 * Whether two chat structures match field by field. The provider keeps the earlier object while
 * they match, so the parts that read it don't re-render as a reply streams in.
 */
export function sameChatStructure(a: ChatStructure, b: ChatStructure): boolean {
  if (a === b) return true;
  return (
    a.id === b.id &&
    a.connection === b.connection &&
    a.hasSnapshot === b.hasSnapshot &&
    a.feedError === b.feedError &&
    a.row === b.row &&
    a.title === b.title &&
    a.folder === b.folder &&
    a.parent?.id === b.parent?.id &&
    a.parent?.name === b.parent?.name &&
    a.readThrough === b.readThrough &&
    a.lastTurnCreatedAt === b.lastTurnCreatedAt &&
    a.latestTurnWorking === b.latestTurnWorking &&
    a.started === b.started &&
    a.away === b.away &&
    a.fresh === b.fresh &&
    sameHeader(a.header, b.header) &&
    sameRun(a.latestRun, b.latestRun) &&
    sameRun(a.activeRun, b.activeRun) &&
    sameChangesCard(a.latestTurnChanges, b.latestTurnChanges) &&
    sameInbox(a.liveInbox, b.liveInbox) &&
    sameHostStatus(a.host.status, b.host.status) &&
    sameStatusCopy(a.host.copy, b.host.copy)
  );
}
