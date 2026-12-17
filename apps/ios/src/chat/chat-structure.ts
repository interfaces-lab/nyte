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
 * Everything about the open chat that stays steady while a reply streams token by token: header,
 * dock, composer, model chip, asks and footer read this so streaming only re-renders the transcript.
 */
export interface ChatStructure {
  readonly id: IdChat;
  readonly connection: Connection;
  readonly hasSnapshot: boolean;
  readonly feedError: string | undefined;
  readonly header: ChatsChatHeader | undefined;
  readonly row: ChatsRow | undefined;
  readonly title: string;
  readonly folder: string | undefined;
  readonly parent: { readonly id: IdChat; readonly name: string } | undefined;
  readonly readThrough: StoreSequence | undefined;
  readonly lastTurnCreatedAt: string | undefined;
  readonly latestRun: ChatsRunView | undefined;
  readonly activeRun: ChatsRunView | undefined;
  readonly latestTurnWorking: boolean;
  readonly latestTurnChanges: ChatsCard | undefined;
  readonly liveInbox: readonly StoreItem[] | undefined;
  readonly started: boolean;
  readonly host: { readonly status: HostStatus; readonly copy: StatusCopy };
  readonly away: string | undefined;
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

/** Whether two chat structures match field by field, so chrome keeps its identity while text streams. */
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
