import type { Unsent } from "@nyte-ai/sdk/connect";
import type {
  CanvasView,
  ChatsRetry,
  IdChat,
  IdEntry,
  IdRun,
  StoreFile,
  StoreItem,
} from "@nyte-ai/sdk/server";
import {
  earlierQueued,
  failureNotice,
  parseTimestampMs,
  PLANNING_LABEL,
  runFailure,
  stepGroupLine,
  toolStatus,
  transcriptPartKey,
} from "@nyte-ai/sdk/view";
import type { Recovery, ToolMessage, TurnView } from "@nyte-ai/sdk/view";

/** How a message of the person's stands: landed, on its way, refused, or waiting in the inbox. */
export type UserDelivery =
  | { readonly kind: "sent" }
  | { readonly kind: "sending" }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "queued" }
  | { readonly kind: "held" }
  | { readonly kind: "joining" };

/** Where a message waits before it is a turn: the server's inbox, or this iPhone's outbox. */
export type Waiting = "inbox" | "outbox";

export type WorkTone =
  | "working"
  | "retrying"
  | "needsYou"
  | "done"
  | "stopped"
  | "failed"
  | "stale";

/** A work line's words: its lead, a detail after it, and a note under it. */
export interface WorkWords {
  readonly tone: WorkTone;
  readonly lead: string;
  readonly detail: string | undefined;
  readonly note: string | undefined;
  /** What gets a failed run going again, when a reply alone won't. */
  readonly recovery?: Recovery;
  /** The provider error a working run waits out, which the line counts down. */
  readonly retry?: ChatsRetry;
}

export type TranscriptRow =
  | { readonly kind: "earlier"; readonly id: string }
  | { readonly kind: "unread"; readonly id: string }
  | { readonly kind: "time"; readonly id: string; readonly at: number }
  | {
      readonly kind: "user";
      readonly id: string;
      readonly entry: IdEntry;
      readonly text: string;
      readonly files: readonly StoreFile[];
      readonly delivery: UserDelivery;
      /** Where the message waits, while it does; a landed one is a turn. */
      readonly waiting?: Waiting;
      /** The queued message this one can move ahead of, while it waits in the queue. */
      readonly queuedBefore?: IdEntry;
    }
  | {
      readonly kind: "parent";
      readonly id: string;
      readonly text: string;
      readonly parent: IdChat | undefined;
    }
  | { readonly kind: "relayed"; readonly id: string; readonly from: IdChat; readonly text: string }
  | {
      readonly kind: "answer";
      readonly id: string;
      readonly text: string;
      readonly streaming: boolean;
      /** The turn whose steps View Activity opens. */
      readonly activity?: IdEntry;
      /** The entry a fork from this answer goes up to. */
      readonly fork?: IdEntry;
    }
  | {
      readonly kind: "work";
      readonly id: string;
      readonly turn: IdEntry;
      readonly words: WorkWords;
      /** When the run started, while the line keeps its time. */
      readonly startedAt: number | undefined;
    }
  | { readonly kind: "agents"; readonly id: string; readonly messages: readonly ToolMessage[] }
  | { readonly kind: "canvas"; readonly id: string; readonly view: CanvasView }
  | { readonly kind: "summary"; readonly id: string; readonly text: string }
  | { readonly kind: "marker"; readonly id: string; readonly text: string }
  | { readonly kind: "jobs"; readonly id: string; readonly run: IdRun };

export type WorkRow = Extract<TranscriptRow, { kind: "work" }>;

/** One list item: its row, keyed by the row's id, and whether it sits under a work line. */
export interface TranscriptItem {
  readonly messageId: string;
  readonly row: TranscriptRow;
  readonly afterWork: boolean;
}

/** What the transcript draws from: the shared turn views and the messages still waiting. */
export interface TranscriptSource {
  readonly turns: readonly TurnView[];
  readonly inbox: readonly StoreItem[];
  /** This chat's messages in the outbox, oldest first. */
  readonly unsent: readonly Unsent[];
  /** The chat whose agent started this one; its messages here are that agent's, not the person's. */
  readonly parent: IdChat | undefined;
  /** Older turns are left to read. */
  readonly earlier: boolean;
  /** The row the first unread reply is in. */
  readonly unread: string | undefined;
  /** Whether the turns are current with the server. */
  readonly fresh: boolean;
  /** The runs whose background jobs have ended, with reports to show after their turns. */
  readonly reports?: ReadonlySet<IdRun>;
}

const TIMESTAMP_GAP = 15 * 60_000;

function words(tone: WorkTone, lead: string, detail?: string, note?: string): WorkWords {
  return { tone, lead, detail: detail === undefined ? undefined : `· ${detail}`, note };
}

function cutOff(message: ToolMessage): boolean {
  const word = toolStatus(message).word;
  return word === "Stopped" || word === "Interrupted";
}

function workingWords(view: TurnView, fresh: boolean): WorkWords {
  if (!fresh) return words("stale", "Last seen working");
  if (view.run?.status === "stopping") return words("working", "Stopping…");
  if (view.run?.status === "unresponsive") {
    return words("failed", "Not responding", undefined, "Stop again to force it");
  }
  if (view.run?.waiting?.on === "owner") return words("needsYou", "Waiting for your answer");
  if (view.live.waiting !== undefined) return words("working", view.live.waiting);
  if (view.retry !== undefined) {
    return { ...words("retrying", "Retrying", view.retry.reason), retry: view.retry };
  }

  const last = view.parts.at(-1);
  if (last?.kind === "step" && view.live.state === "grouped") {
    const line = stepGroupLine({ messages: last.messages, durationMs: 0, running: true });
    return words("working", line.detail === undefined ? line.verb : `${line.verb} ${line.detail}`);
  }
  if (last?.kind === "response" && last.messages.some((m) => m.status.kind === "live")) {
    return words("working", "Writing");
  }
  return words("working", PLANNING_LABEL);
}

function endedWords(view: TurnView, replied: boolean): WorkWords | undefined {
  const failure = view.lastOfRun ? runFailure(view.run) : undefined;
  if (failure !== undefined && failure.class !== "aborted") {
    const notice = failureNotice(failure);
    return {
      ...words(
        "failed",
        "Failed",
        notice.text,
        notice.recovery === undefined ? "Reply to retry" : undefined,
      ),
      recovery: notice.recovery,
    };
  }
  if (view.lastOfRun && view.state === "stopped") {
    const unfinished = view.messages.filter(
      (message): message is ToolMessage => message.partKind === "tool" && cutOff(message),
    ).length;
    return words(
      "stopped",
      "Stopped",
      unfinished === 0
        ? undefined
        : `${String(unfinished)} ${unfinished === 1 ? "tool" : "tools"} didn't finish`,
      view.run?.error,
    );
  }
  const worked =
    view.parts.some((part) => part.kind === "step" || part.kind === "agents") ||
    (view.turn.work.calls ?? 0) > 0;
  return !replied && worked && view.run !== undefined
    ? words("done", "Finished without a reply")
    : undefined;
}

function promptRow(view: TurnView, parent: IdChat | undefined): TranscriptRow | undefined {
  const { turn } = view;
  const text = turn.text ?? "";
  const files = turn.files ?? [];
  if (text === "" && files.length === 0) return undefined;
  const id = `prompt:${turn.id}`;
  if (turn.from !== undefined) return { kind: "relayed", id, from: turn.from, text };
  if (parent !== undefined) return { kind: "parent", id, text, parent };
  return { kind: "user", id, entry: turn.id, text, files, delivery: { kind: "sent" } };
}

function turnRows(view: TurnView, fresh: boolean): { rows: TranscriptRow[]; work?: WorkRow } {
  const rows: TranscriptRow[] = [];
  for (const part of view.parts) {
    const id = transcriptPartKey(part);
    switch (part.kind) {
      case "step":
        break;
      case "agents":
        rows.push({ kind: "agents", id, messages: part.messages });
        break;
      case "response":
        rows.push({
          kind: "answer",
          id,
          text: part.messages.map((message) => message.state.markdown).join("\n\n"),
          streaming: part.messages.some((message) => message.status.kind === "live"),
        });
        break;
      case "part": {
        const { message } = part;
        if (message.partKind === "canvas") rows.push({ kind: "canvas", id, view: message.state });
        else if (message.partKind === "compaction") {
          rows.push(
            /\S/u.test(message.state.markdown)
              ? { kind: "summary", id, text: message.state.markdown }
              : { kind: "marker", id, text: "Earlier context summarized" },
          );
        }
        break;
      }
    }
  }

  const answer = view.turn.answer;
  if (answer !== undefined) {
    rows.push({
      kind: "answer",
      id: `answer:${answer.id}`,
      text: answer.text,
      streaming: false,
      fork: answer.id,
    });
  }

  const replied = rows.some((row) => row.kind === "answer" && /\S/u.test(row.text));
  const lead = view.working ? workingWords(view, fresh) : endedWords(view, replied);
  if (lead !== undefined) {
    const work: WorkRow = {
      kind: "work",
      id: `work:${view.turn.id}`,
      turn: view.turn.id,
      words: lead,
      startedAt:
        view.working && fresh && lead.tone === "working" && view.run?.status !== "stopping"
          ? parseTimestampMs(view.run?.created_at)
          : undefined,
    };
    return { rows, work };
  }

  const worked = view.parts.some((part) => part.kind !== "response");
  const last = rows.findLastIndex((row) => row.kind === "answer");
  const reply = rows[last];
  if (worked && reply?.kind === "answer") rows[last] = { ...reply, activity: view.turn.id };
  return { rows };
}

function waitingRows(source: TranscriptSource): TranscriptRow[] {
  const working = source.turns.at(-1)?.working === true;
  const landed = new Set<string>([
    ...source.turns.map((view) => view.turn.id),
    ...source.inbox.map((item) => item.id),
  ]);

  const inbox = source.inbox.map((item): TranscriptRow => {
    const before = earlierQueued(source.inbox, item.id);
    const delivery: UserDelivery =
      item.held === true
        ? { kind: "held" }
        : item.delivery === "queue"
          ? { kind: "queued" }
          : working
            ? { kind: "joining" }
            : { kind: "sending" };
    return {
      kind: "user",
      id: `inbox:${item.id}`,
      entry: item.id,
      text: item.text,
      files: item.files ?? [],
      delivery,
      waiting: "inbox",
      ...(before === undefined ? {} : { queuedBefore: before }),
    };
  });

  const outbox = source.unsent.flatMap((message): TranscriptRow[] =>
    landed.has(message.id)
      ? []
      : [
          {
            kind: "user",
            id: `outbox:${message.id}`,
            entry: message.id,
            text: message.text,
            files: [],
            delivery:
              message.state === "refused"
                ? { kind: "refused", reason: message.error.message }
                : { kind: "sending" },
            waiting: "outbox",
          },
        ],
  );

  return [...inbox, ...outbox];
}

/**
 * The transcript's rows: each turn's prompt, its agents, canvases and replies, and a work line
 * where the turn needs one, then the messages still waiting, with the working turn's line last.
 * Step groups stay off the transcript; the run sheet shows them.
 */
export function transcriptRows(source: TranscriptSource): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  let prompted: number | undefined;
  let live: WorkRow | undefined;

  if (source.earlier) rows.push({ kind: "earlier", id: "earlier" });

  for (const view of source.turns) {
    const prompt = promptRow(view, source.parent);
    if (prompt !== undefined) {
      const at = parseTimestampMs(view.turn.created_at);
      if (prompted === undefined || at - prompted >= TIMESTAMP_GAP) {
        rows.push({ kind: "time", id: `time:${view.turn.id}`, at });
      }
      prompted = at;
      rows.push(prompt);
    }

    const turn = turnRows(view, source.fresh);
    for (const row of turn.rows) {
      if (row.id === source.unread) rows.push({ kind: "unread", id: "unread" });
      rows.push(row);
    }
    if (turn.work !== undefined) {
      if (view.working) live = turn.work;
      else rows.push(turn.work);
    }
    const run = view.lastOfRun ? view.run?.id : undefined;
    if (run !== undefined && source.reports?.has(run) === true) {
      rows.push({ kind: "jobs", id: `jobs:${run}`, run });
    }
  }

  rows.push(...waitingRows(source));
  if (live !== undefined) rows.push(live);
  return rows;
}

/** Whether two rows with the same id draw the same, so the list keeps the old one and its size. */
export function sameRow(a: TranscriptRow, b: TranscriptRow): boolean {
  switch (a.kind) {
    case "answer":
      return (
        b.kind === "answer" &&
        a.text === b.text &&
        a.streaming === b.streaming &&
        a.activity === b.activity
      );
    case "agents":
      return (
        b.kind === "agents" &&
        a.messages.length === b.messages.length &&
        a.messages.every((message, index) => {
          const other = b.messages[index];
          return (
            other !== undefined &&
            message.id === other.id &&
            message.status.kind === other.status.kind &&
            message.state.phase === other.state.phase &&
            JSON.stringify(message.state.class) === JSON.stringify(other.state.class)
          );
        })
      );
    case "summary":
    case "parent":
    case "relayed":
    case "user":
    case "canvas":
    case "work":
    case "time":
    case "marker":
    case "earlier":
    case "unread":
    case "jobs":
      return JSON.stringify(a) === JSON.stringify(b);
  }
}

/**
 * One transcript's items across renders. An item whose row draws the same as before stays the
 * same object, so the list doesn't render it again or lose its measured height.
 */
export function createTranscriptItems(): (source: TranscriptSource) => readonly TranscriptItem[] {
  let previous = new Map<string, TranscriptItem>();

  return (source) => {
    const rows = transcriptRows(source);
    const items = rows.map((row, index): TranscriptItem => {
      const afterWork = rows[index - 1]?.kind === "work";
      const old = previous.get(row.id);
      return old !== undefined && old.afterWork === afterWork && sameRow(old.row, row)
        ? old
        : { messageId: row.id, row, afterWork };
    });
    previous = new Map(items.map((item) => [item.messageId, item]));
    return items;
  };
}
