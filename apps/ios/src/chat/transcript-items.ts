import type { OutboxFile, Unsent } from "@nyte-ai/sdk/connect";
import type {
  CanvasDraftView,
  CanvasView,
  ChatsRetry,
  ChatsRunView,
  ChatsTurn,
  IdChat,
  IdEntry,
  IdRun,
  StoreEnd,
  StoreFile,
  StoreItem,
  StoreModel,
} from "@nyte-ai/sdk/server";
import {
  clippedStep,
  earlierQueued,
  failureLine,
  failureNotice,
  firstQuestionText,
  heldSince,
  holdsSteers,
  jobLine,
  mayHoldIslands,
  parseTimestampMs,
  PLANNING_LABEL,
  questionCall,
  replySegments,
  runFailure,
  runIsActive,
  startsWithQuestion,
  stepGroupLine,
  toolStatus,
  turnGroupKey,
} from "@nyte-ai/sdk/view";
import type {
  ClippedText,
  Recovery,
  ReplySegment,
  StepPart,
  TextPart,
  ToolClass,
  ToolPart,
  TurnGroup,
  TurnView,
} from "@nyte-ai/sdk/view";
import { sameFiles, sameRetry } from "./chat-structure.ts";

export type UserDelivery =
  | { readonly kind: "sent" }
  | { readonly kind: "sending" }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "queued" }
  | { readonly kind: "held"; readonly since?: string }
  | { readonly kind: "joining" };

type Waiting = "inbox" | "outbox";

type WorkTone = "working" | "retrying" | "needsYou" | "done" | "stopped" | "failed" | "stale";

export interface WorkWords {
  readonly tone: WorkTone;
  readonly lead: string;
  readonly detail: string | undefined;
  readonly note: string | undefined;
  readonly recovery?: Recovery;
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
      readonly clipped: number | undefined;
      readonly files: readonly StoreFile[];
      readonly outboxFiles?: readonly OutboxFile[];
      readonly arriving?: true;
      readonly delivery: UserDelivery;
      readonly waiting?: Waiting;
      readonly queuedBefore?: IdEntry;
    }
  | {
      readonly kind: "parent";
      readonly id: string;
      readonly text: string;
      readonly parent: IdChat;
      readonly model: StoreModel | undefined;
      readonly note: string | undefined;
    }
  | {
      readonly kind: "relayed";
      readonly id: string;
      readonly from: IdChat;
      readonly text: string;
      readonly end: StoreEnd | undefined;
      readonly note: string | undefined;
    }
  | {
      readonly kind: "answer";
      readonly id: string;
      readonly text: string;
      readonly streaming: boolean;
      readonly segments?: readonly ReplySegment[];
      readonly entry: IdEntry | undefined;
      readonly cut: ClippedText | undefined;
      readonly activity?: IdEntry;
      readonly fork?: IdEntry;
    }
  | {
      readonly kind: "work";
      readonly id: string;
      readonly turn: IdEntry;
      readonly words: WorkWords;
      readonly startedAt: number | undefined;
    }
  | { readonly kind: "agents"; readonly id: string; readonly calls: readonly ToolPart[] }
  | {
      readonly kind: "canvas";
      readonly id: string;
      readonly view: CanvasView | undefined;
      readonly draft: CanvasDraftView | undefined;
    }
  | { readonly kind: "summary"; readonly id: string; readonly text: string }
  | { readonly kind: "marker"; readonly id: string; readonly text: string }
  | { readonly kind: "jobs"; readonly id: string; readonly run: IdRun };

export type WorkRow = Extract<TranscriptRow, { kind: "work" }>;

export interface TranscriptItem {
  readonly messageId: string;
  readonly row: TranscriptRow;
  readonly afterWork: boolean;
}

export interface TranscriptSource {
  readonly turns: readonly TurnView[];
  readonly runs: readonly ChatsRunView[];
  readonly inbox: readonly StoreItem[];
  readonly held: boolean;
  readonly unsent: readonly Unsent[];
  readonly parent: IdChat | undefined;
  readonly earlier: boolean;
  readonly unread: string | undefined;
  readonly compacting: boolean;
  readonly fresh: boolean;
  readonly reports?: ReadonlySet<IdRun>;
}

const TIMESTAMP_GAP = 15 * 60_000;

function words(tone: WorkTone, lead: string, detail?: string, note?: string): WorkWords {
  return { tone, lead, detail: detail === undefined ? undefined : `· ${detail}`, note };
}

function cutOff(call: ToolPart): boolean {
  const word = toolStatus(call).word;
  return word === "Stopped" || word === "Interrupted";
}

interface CachedStepGroupWords {
  readonly parts: readonly StepPart[];
  readonly words: WorkWords;
}

function sameRunningStepTools(prev: readonly StepPart[], next: readonly StepPart[]): boolean {
  if (prev === next) return true;
  if (Math.abs(prev.length - next.length) > 1) return false;
  const shared = Math.min(prev.length, next.length);
  const settled = prev.length === next.length ? shared - 1 : shared;
  for (let i = 0; i < settled; i += 1) {
    if (prev[i] !== next[i]) return false;
  }
  if (prev.length !== next.length) {
    return (prev.length > next.length ? prev : next)[shared]?.kind === "thinking";
  }
  if (shared === 0) return true;
  const a = prev[settled];
  const b = next[settled];
  return (
    a === b ||
    (a?.kind === "thinking" && b?.kind === "thinking") ||
    (a?.kind === "tool" &&
      b?.kind === "tool" &&
      a.phase === b.phase &&
      a.phase !== "ok" &&
      sameToolClass(a.class, b.class))
  );
}

function workingWords(
  view: TurnView,
  fresh: boolean,
  prevStepGroup: CachedStepGroupWords | undefined,
): { readonly words: WorkWords; readonly stepGroup?: CachedStepGroupWords } {
  if (!fresh) return { words: words("stale", "Last seen working") };
  if (view.run?.status === "stopping") return { words: words("working", "Stopping…") };
  if (view.run?.status === "unresponsive") {
    return { words: words("failed", "Not responding", undefined, "Stop again to force it") };
  }
  if (view.run?.waiting?.on === "owner") {
    return { words: words("needsYou", "Waiting for your answer") };
  }
  if (view.live.waiting !== undefined) return { words: words("working", view.live.waiting) };
  if (view.retry !== undefined) {
    return { words: { ...words("retrying", "Retrying", view.retry.reason), retry: view.retry } };
  }

  const last = view.groups.at(-1);
  if (last?.kind === "step" && view.live.grouped) {
    if (prevStepGroup !== undefined && sameRunningStepTools(prevStepGroup.parts, last.parts)) {
      return {
        words: prevStepGroup.words,
        stepGroup: { parts: last.parts, words: prevStepGroup.words },
      };
    }
    const line = stepGroupLine({ parts: last.parts, durationMs: 0, running: true });
    const built = words(
      "working",
      line.detail === undefined ? line.verb : `${line.verb} ${line.detail}`,
    );
    return { words: built, stepGroup: { parts: last.parts, words: built } };
  }
  if (last?.kind === "response" && last.parts.some((text) => text.live)) {
    return { words: words("working", "Writing") };
  }
  return { words: words("working", PLANNING_LABEL) };
}

function steeredWords(view: TurnView): WorkWords | undefined {
  const parts = view.groups.flatMap((group) => (group.kind === "step" ? group.parts : []));
  if (parts.length === 0) return undefined;
  const line = stepGroupLine({ parts, durationMs: 0, running: false });

  return words("done", line.detail === undefined ? line.verb : `${line.verb} ${line.detail}`);
}

function endedWords(view: TurnView, replied: boolean): WorkWords | undefined {
  const failure = view.lastOfRun ? runFailure(view.run) : undefined;
  if (failure !== undefined && failure.class !== "aborted") {
    const notice = failureNotice(failure);
    return {
      ...words(
        "failed",
        "Failed",
        failureLine(notice),
        notice.recovery === undefined ? "Reply to retry" : undefined,
      ),
      recovery: notice.recovery,
    };
  }
  if (view.lastOfRun && view.state === "stopped") {
    const unfinished = view.parts.filter((part) => part.kind === "tool" && cutOff(part)).length;
    return words(
      "stopped",
      "Stopped",
      unfinished === 0
        ? undefined
        : `${String(unfinished)} ${unfinished === 1 ? "tool" : "tools"} didn't finish`,
      view.run?.error,
    );
  }
  if (replied) return undefined;
  if (view.run?.status === "completed") {
    const question = questionCall(view.parts.at(-1));
    if (question !== undefined) {
      return words("done", "Asked a question", firstQuestionText(question.args));
    }
  }
  if (!view.lastOfRun) return steeredWords(view);
  const worked =
    view.groups.some((group) => group.kind === "step" || group.kind === "agents") ||
    (view.turn.work.calls ?? 0) > 0;
  return worked && view.run !== undefined ? words("done", "Finished without a reply") : undefined;
}

const EARLIER_ROW: TranscriptRow = { kind: "earlier", id: "earlier" };
const UNREAD_ROW: TranscriptRow = { kind: "unread", id: "unread" };
const COMPACTING_ROW: TranscriptRow = {
  kind: "marker",
  id: "compacting",
  text: "Summarizing chat context…",
};
const SENT_DELIVERY: UserDelivery = { kind: "sent" };
const SENDING_DELIVERY: UserDelivery = { kind: "sending" };
const QUEUED_DELIVERY: UserDelivery = { kind: "queued" };
const HELD_DELIVERY: UserDelivery = { kind: "held" };
const JOINING_DELIVERY: UserDelivery = { kind: "joining" };
const EMPTY_FILES: readonly StoreFile[] = [];

function agentRow(
  id: string,
  {
    job,
    from,
    end,
    sent_by: sender,
    text = "",
  }: Pick<ChatsTurn, "job" | "from" | "end" | "sent_by" | "text">,
  note?: string,
): TranscriptRow | undefined {
  if (job !== undefined) {
    const line = jobLine(job, end);
    return { kind: "marker", id, text: note === undefined ? line : `${line} · ${note}` };
  }
  if (from !== undefined) return { kind: "relayed", id, from, text, end, note };
  if (sender !== undefined) {
    return { kind: "parent", id, text, parent: sender.chat, model: sender.model, note };
  }
  return undefined;
}

function promptRow({ turn }: TurnView, parent: IdChat | undefined): TranscriptRow | undefined {
  const id = `prompt:${turn.id}`;
  const agent = agentRow(id, turn);
  if (agent !== undefined) return agent;
  const { text = "", clipped, files = EMPTY_FILES } = turn;
  if (parent !== undefined && text !== "") {
    return { kind: "parent", id, text, parent, model: undefined, note: undefined };
  }
  if (text === "" && files.length === 0) return undefined;
  return { kind: "user", id, entry: turn.id, text, clipped, files, delivery: SENT_DELIVERY };
}

const NO_ROWS: readonly TranscriptRow[] = [];
const groupRowsCache = new WeakMap<TurnGroup, readonly TranscriptRow[]>();

function groupRows(group: TurnGroup): readonly TranscriptRow[] {
  if (group.kind === "step") return NO_ROWS;
  const cached = groupRowsCache.get(group);
  if (cached !== undefined) return cached;
  const id = turnGroupKey(group);
  let rows = NO_ROWS;
  switch (group.kind) {
    case "agents":
      rows = [{ kind: "agents", id, calls: group.parts }];
      break;
    case "response":
      rows = answerRows(group.parts);
      break;
    case "part": {
      const { part } = group;
      if (part.kind === "canvas") {
        rows = [{ kind: "canvas", id, view: part.canvas, draft: part.draft }];
      } else if (part.kind === "compaction") {
        rows = [
          /\S/u.test(part.markdown)
            ? { kind: "summary", id, text: part.markdown }
            : { kind: "marker", id, text: "Earlier context summarized" },
        ];
      }
      break;
    }
  }
  groupRowsCache.set(group, rows);
  return rows;
}

function answerRows(texts: readonly TextPart[]): readonly TranscriptRow[] {
  const replies: TextPart[][] = [];
  for (const part of texts) {
    const last = replies.at(-1);
    if (last !== undefined && last[0]?.step?.entry === part.step?.entry) last.push(part);
    else replies.push([part]);
  }
  return replies.map((parts) => {
    const text = parts.map((part) => part.markdown).join("\n\n");
    const [cut] = parts.flatMap(({ step }) => (step && clippedStep(step)) ?? []);
    return {
      kind: "answer",
      id: turnGroupKey({ kind: "response", parts }),
      text,
      streaming: parts.some((part) => part.live),
      entry: parts[0]?.step?.entry,
      cut: cut && parts.length > 1 ? { ...cut, part: undefined } : cut,
      ...islandSegments(text, parts),
    };
  });
}

function islandSegments(
  text: string,
  parts: readonly TextPart[] | undefined,
): { readonly segments?: readonly ReplySegment[] } {
  return parts === undefined || !mayHoldIslands(text) ? {} : { segments: replySegments(parts) };
}

function replyGroup(view: TurnView): TurnGroup | undefined {
  if (view.turn.answer !== undefined) return undefined;
  const last = view.groups.at(-1);
  return last?.kind === "response" ? last : undefined;
}

function runReplies(
  view: TurnView,
  runs: readonly ChatsRunView[],
): ReadonlySet<IdEntry | undefined> {
  const texts = view.parts.filter((part) => part.kind === "text");
  const latest = parseTimestampMs(view.run?.created_at);
  return new Set(
    runs
      .map((run) => parseTimestampMs(run.created_at))
      .filter((started) => started <= latest)
      .map((started) => texts.findLast((text) => text.at < started)?.step?.entry),
  );
}

function turnRows(
  view: TurnView,
  runs: readonly ChatsRunView[],
  fresh: boolean,
  prevStepGroup: CachedStepGroupWords | undefined,
): {
  readonly rows: TranscriptRow[];
  readonly work?: WorkRow;
  readonly stepGroup?: CachedStepGroupWords;
} {
  const rows: TranscriptRow[] = [];
  const shown = replyGroup(view);
  const earlierReplies = view.state === "completed" ? runReplies(view, runs) : undefined;
  let replied = false;
  for (let i = 0; i < view.groups.length; i += 1) {
    const group = view.groups[i];
    if (group === undefined) continue;
    const isReply =
      group === shown ||
      (view.state === "completed" &&
        group.kind === "response" &&
        startsWithQuestion(view.groups[i + 1]));
    replied ||= isReply;
    for (const row of groupRows(group)) {
      if (
        earlierReplies === undefined ||
        isReply ||
        row.kind !== "answer" ||
        earlierReplies.has(row.entry)
      ) {
        rows.push(row);
      }
    }
  }

  const answer = view.turn.answer;
  if (answer !== undefined) {
    rows.push({
      kind: "answer",
      id: view.reply === undefined ? `answer:${answer.id}` : turnGroupKey(view.reply),
      text: answer.text,
      streaming: false,
      entry: answer.id,
      cut:
        answer.clipped === undefined
          ? undefined
          : { key: answer.id, entry: answer.id, part: undefined },
      fork: answer.id,
      ...islandSegments(answer.text, view.reply?.parts),
    });
  }

  let lead: WorkWords | undefined;
  let stepGroup: CachedStepGroupWords | undefined;
  if (view.working) {
    const working = workingWords(view, fresh, prevStepGroup);
    lead = working.words;
    stepGroup = working.stepGroup;
  } else {
    lead = endedWords(view, replied || /\S/u.test(answer?.text ?? ""));
  }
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
    return { rows, work, stepGroup };
  }

  const worked = view.groups.some((group) => group !== shown);
  const last = rows.findLastIndex((row) => row.kind === "answer");
  const reply = rows[last];
  if (worked && reply?.kind === "answer") rows[last] = { ...reply, activity: view.turn.id };
  return { rows };
}

function waitingRows(source: TranscriptSource): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  const { inbox, unsent } = source;
  const working = source.runs.some(runIsActive);
  const since = heldSince({ chat: source, runs: source.runs });
  const held: UserDelivery = since === undefined ? HELD_DELIVERY : { kind: "held", since };
  const note = source.held ? "Held until your next message" : "Lands at the next response";
  const steersHeld = holdsSteers({ chat: source, runs: source.runs });

  for (let i = 0; i < inbox.length; i += 1) {
    const item = inbox[i];
    if (item === undefined) continue;
    const agent = agentRow(`inbox:${item.id}`, item, note);
    if (agent !== undefined) {
      rows.push(agent);
      continue;
    }
    const before = earlierQueued(inbox, item.id);
    const delivery: UserDelivery = (item.delivery === "queue" ? source.held : steersHeld)
      ? held
      : item.delivery === "queue"
        ? QUEUED_DELIVERY
        : working
          ? JOINING_DELIVERY
          : SENDING_DELIVERY;
    rows.push({
      kind: "user",
      id: item.files?.length ? `prompt:${item.id}` : `inbox:${item.id}`,
      entry: item.id,
      text: item.text,
      clipped: item.clipped,
      files: item.files ?? EMPTY_FILES,
      delivery,
      waiting: "inbox",
      ...(before === undefined ? {} : { queuedBefore: before }),
    });
  }

  if (unsent.length > 0) {
    const landed = new Set<string>();
    for (let i = 0; i < source.turns.length; i += 1) {
      const view = source.turns[i];
      if (view !== undefined) landed.add(view.turn.id);
    }
    for (let i = 0; i < inbox.length; i += 1) {
      const item = inbox[i];
      if (item !== undefined) landed.add(item.id);
    }
    for (let i = 0; i < unsent.length; i += 1) {
      const message = unsent[i];
      if (message === undefined || landed.has(message.id)) continue;
      rows.push({
        kind: "user",
        id: message.files?.length ? `prompt:${message.id}` : `outbox:${message.id}`,
        entry: message.id,
        text: message.text,
        clipped: undefined,
        files: EMPTY_FILES,
        outboxFiles: message.files,
        delivery:
          message.state === "refused"
            ? { kind: "refused", reason: message.error.message }
            : SENDING_DELIVERY,
        waiting: "outbox",
      });
    }
  }

  return rows;
}

function sameDelivery(a: UserDelivery, b: UserDelivery): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  if (a.kind === "held" && b.kind === "held") return a.since === b.since;
  return a.kind !== "refused" || (b.kind === "refused" && a.reason === b.reason);
}

function sameWorkWords(a: WorkWords, b: WorkWords): boolean {
  if (a === b) return true;
  return (
    a.tone === b.tone &&
    a.lead === b.lead &&
    a.detail === b.detail &&
    a.note === b.note &&
    a.recovery === b.recovery &&
    sameRetry(a.retry, b.retry)
  );
}

function sameCanvasView(a: CanvasView | undefined, b: CanvasView | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return (
    a.canvas === b.canvas &&
    a.call === b.call &&
    a.title === b.title &&
    a.runtime === b.runtime &&
    a.height === b.height &&
    a.version === b.version &&
    a.latest === b.latest
  );
}

function sameToolClass(a: ToolClass, b: ToolClass): boolean {
  if (a === b) return true;
  switch (a.kind) {
    case "pending":
      return b.kind === "pending" && a.tool === b.tool;
    case "read":
      return b.kind === "read" && a.path === b.path;
    case "list":
      return b.kind === "list" && a.path === b.path;
    case "edit":
      return b.kind === "edit" && a.path === b.path;
    case "search":
      return b.kind === "search" && a.query === b.query && a.path === b.path && a.files === b.files;
    case "shell":
      return b.kind === "shell" && a.command === b.command && a.description === b.description;
    case "delegate":
      return (
        b.kind === "delegate" && a.role === b.role && a.title === b.title && a.child === b.child
      );
    case "script":
      return b.kind === "script";
    case "mcp":
      return b.kind === "mcp" && a.server === b.server && a.title === b.title;
    case "custom":
      return (
        b.kind === "custom" &&
        a.name === b.name &&
        a.detail === b.detail &&
        a.verbs?.running === b.verbs?.running
      );
    default: {
      const exhaustive: never = a;
      return exhaustive;
    }
  }
}

function sameAgentCalls(a: readonly ToolPart[], b: readonly ToolPart[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ma = a[i];
    const mb = b[i];
    if (ma === mb) continue;
    if (
      ma === undefined ||
      mb === undefined ||
      ma.id !== mb.id ||
      ma.phase !== mb.phase ||
      !sameToolClass(ma.class, mb.class)
    ) {
      return false;
    }
  }
  return true;
}

function sameRow(a: TranscriptRow, b: TranscriptRow): boolean {
  if (a === b) return true;
  if (a.id !== b.id) return false;
  switch (a.kind) {
    case "earlier":
      return b.kind === "earlier";
    case "unread":
      return b.kind === "unread";
    case "time":
      return b.kind === "time" && Object.is(a.at, b.at);
    case "user":
      return (
        b.kind === "user" &&
        a.entry === b.entry &&
        a.text === b.text &&
        a.clipped === b.clipped &&
        a.waiting === b.waiting &&
        a.queuedBefore === b.queuedBefore &&
        a.outboxFiles === b.outboxFiles &&
        a.arriving === b.arriving &&
        sameDelivery(a.delivery, b.delivery) &&
        sameFiles(a.files, b.files)
      );
    case "parent":
      return b.kind === "parent" && a.text === b.text && a.parent === b.parent && a.note === b.note;
    case "relayed":
      return (
        b.kind === "relayed" &&
        a.from === b.from &&
        a.text === b.text &&
        a.end === b.end &&
        a.note === b.note
      );
    case "answer":
      return (
        b.kind === "answer" &&
        a.text === b.text &&
        a.streaming === b.streaming &&
        (a.cut === undefined) === (b.cut === undefined) &&
        (a.segments === undefined) === (b.segments === undefined) &&
        a.activity === b.activity &&
        a.fork === b.fork
      );
    case "work":
      return (
        b.kind === "work" &&
        a.turn === b.turn &&
        Object.is(a.startedAt, b.startedAt) &&
        sameWorkWords(a.words, b.words)
      );
    case "agents":
      return b.kind === "agents" && sameAgentCalls(a.calls, b.calls);
    case "canvas":
      return b.kind === "canvas" && sameCanvasView(a.view, b.view) && a.draft === b.draft;
    case "summary":
      return b.kind === "summary" && a.text === b.text;
    case "marker":
      return b.kind === "marker" && a.text === b.text;
    case "jobs":
      return b.kind === "jobs" && a.run === b.run;
    default: {
      const exhaustive: never = a;
      return exhaustive;
    }
  }
}

interface CachedTurnSlice {
  readonly view: TurnView;
  readonly parent: IdChat | undefined;
  readonly fresh: boolean;
  readonly unread: string | undefined;
  readonly containsUnread: boolean;
  readonly hasReport: boolean;
  readonly hasPrompt: boolean;
  readonly promptAt: number;
  readonly showTime: boolean;
  readonly prevWasWork: boolean;
  readonly endWasWork: boolean;
  readonly liveWork: WorkRow | undefined;
  readonly stepGroup: CachedStepGroupWords | undefined;
  readonly items: readonly TranscriptItem[];
  gen: number;
}

function sliceContainsId(items: readonly TranscriptItem[], id: string): boolean {
  for (let i = 0; i < items.length; i += 1) {
    if (items[i]?.messageId === id) return true;
  }
  return false;
}

export function createTranscriptItems(): (source: TranscriptSource) => readonly TranscriptItem[] {
  const previous = new Map<string, TranscriptItem>();
  const prevById = new Map<IdEntry, CachedTurnSlice>();
  let prevSlices: CachedTurnSlice[] = [];
  let prevEarlier: TranscriptItem | undefined;
  let prevWaiting: TranscriptItem[] = [];
  let prevTail: TranscriptItem | undefined;
  let generation = 0;

  return (source) => {
    generation += 1;
    const gen = generation;
    const stale: TranscriptItem[] = [];
    const { turns, fresh, unread, reports } = source;
    const turnCount = turns.length;

    const resolveItem = (row: TranscriptRow, afterWork: boolean): TranscriptItem => {
      const old = previous.get(row.id);
      if (
        old !== undefined &&
        old.afterWork === afterWork &&
        (old.row === row || sameRow(old.row, row))
      ) {
        return old;
      }
      const arriving =
        old === undefined &&
        gen > 1 &&
        row.kind === "user" &&
        row.delivery.kind === "sending" &&
        row.outboxFiles?.length;
      const next: TranscriptItem = {
        messageId: row.id,
        row: arriving ? { ...row, arriving: true } : row,
        afterWork,
      };
      previous.set(row.id, next);
      return next;
    };

    const items: TranscriptItem[] = [];
    const nextSlices: CachedTurnSlice[] = [];
    let prevWasWork = false;
    let prompted: number | undefined;
    let live: WorkRow | undefined;

    if (source.earlier) {
      const earlierItem = resolveItem(EARLIER_ROW, false);
      items.push(earlierItem);
      prevEarlier = earlierItem;
    } else if (prevEarlier !== undefined) {
      stale.push(prevEarlier);
      prevEarlier = undefined;
    }

    let sameTurnIds = prevSlices.length === turnCount;

    for (let i = 0; i < turnCount; i += 1) {
      const view = turns[i];
      if (view === undefined) continue;
      const turnId = view.turn.id;
      const parent = i === 0 && !source.earlier ? source.parent : undefined;
      const atSameIndex = prevSlices[i];
      const cached =
        atSameIndex !== undefined && atSameIndex.view.turn.id === turnId
          ? atSameIndex
          : prevById.get(turnId);
      if (sameTurnIds && atSameIndex?.view.turn.id !== turnId) sameTurnIds = false;

      const runId = view.lastOfRun ? view.run?.id : undefined;
      const hasReport = runId !== undefined && reports !== undefined && reports.has(runId);

      if (cached !== undefined && cached.view === view) {
        const showTime =
          cached.hasPrompt &&
          (prompted === undefined || cached.promptAt - prompted >= TIMESTAMP_GAP);
        if (cached.hasPrompt) prompted = cached.promptAt;

        const unreadMatch =
          cached.unread === unread || (unread === undefined && !cached.containsUnread);

        if (
          cached.parent === parent &&
          cached.fresh === fresh &&
          unreadMatch &&
          cached.hasReport === hasReport &&
          cached.showTime === showTime &&
          cached.prevWasWork === prevWasWork
        ) {
          cached.gen = gen;
          nextSlices.push(cached);
          const sliceItems = cached.items;
          for (let j = 0; j < sliceItems.length; j += 1) {
            const item = sliceItems[j];
            if (item !== undefined) items.push(item);
          }
          prevWasWork = cached.endWasWork;
          if (cached.liveWork !== undefined) live = cached.liveWork;
          continue;
        }
      }

      const startWasWork = prevWasWork;
      const sliceItems: TranscriptItem[] = [];
      const pushRow = (row: TranscriptRow): void => {
        const item = resolveItem(row, prevWasWork);
        sliceItems.push(item);
        items.push(item);
        prevWasWork = row.kind === "work";
      };

      const prompt = promptRow(view, parent);
      let hasPrompt = false;
      let promptAt = 0;
      let showTime = false;
      if (prompt !== undefined) {
        hasPrompt = true;
        promptAt =
          cached !== undefined &&
          cached.hasPrompt &&
          cached.view.turn.created_at === view.turn.created_at
            ? cached.promptAt
            : parseTimestampMs(view.turn.created_at);
        if (prompted === undefined || promptAt - prompted >= TIMESTAMP_GAP) {
          showTime = true;
          pushRow({ kind: "time", id: `time:${turnId}`, at: promptAt });
        }
        prompted = promptAt;
        pushRow(prompt);
      }

      const turn = turnRows(view, source.runs, fresh, cached?.stepGroup);
      let containsUnread = false;
      for (let j = 0; j < turn.rows.length; j += 1) {
        const row = turn.rows[j];
        if (row === undefined) continue;
        const reply =
          row.kind === "answer" && row.fork !== undefined ? `answer:${row.fork}` : row.id;
        if (unread !== undefined && reply === unread) {
          containsUnread = true;
          pushRow(UNREAD_ROW);
        }
        pushRow(row);
      }

      let liveWork: WorkRow | undefined;
      if (turn.work !== undefined) {
        if (view.working) {
          liveWork = turn.work;
          live = turn.work;
        } else {
          pushRow(turn.work);
        }
      }

      if (runId !== undefined && hasReport) {
        pushRow({ kind: "jobs", id: `jobs:${runId}`, run: runId });
      }

      if (cached !== undefined) {
        cached.gen = gen;
        const oldItems = cached.items;
        for (let j = 0; j < oldItems.length; j += 1) {
          const oldItem = oldItems[j];
          if (oldItem !== undefined && !sliceContainsId(sliceItems, oldItem.messageId)) {
            stale.push(oldItem);
          }
        }
      }

      const slice: CachedTurnSlice = {
        view,
        parent,
        fresh,
        unread,
        containsUnread,
        hasReport,
        hasPrompt,
        promptAt,
        showTime,
        prevWasWork: startWasWork,
        endWasWork: prevWasWork,
        liveWork,
        stepGroup: turn.stepGroup,
        items: sliceItems,
        gen,
      };
      nextSlices.push(slice);
      prevById.set(turnId, slice);
    }

    if (!sameTurnIds) {
      for (let i = 0; i < prevSlices.length; i += 1) {
        const oldSlice = prevSlices[i];
        if (oldSlice === undefined || oldSlice.gen === gen) continue;
        if (prevById.get(oldSlice.view.turn.id) === oldSlice) {
          prevById.delete(oldSlice.view.turn.id);
        }
        for (let j = 0; j < oldSlice.items.length; j += 1) {
          const oldItem = oldSlice.items[j];
          if (oldItem !== undefined) stale.push(oldItem);
        }
      }
    }
    prevSlices = nextSlices;

    const plain =
      live?.kind !== "work" || (live.words.tone === "working" && live.words.lead !== "Stopping…");
    const tail = source.compacting && plain ? COMPACTING_ROW : live;
    const tailItem = tail === undefined ? undefined : resolveItem(tail, prevWasWork);
    if (prevTail !== undefined && prevTail.messageId !== tailItem?.messageId) stale.push(prevTail);
    prevTail = tailItem;
    if (tailItem !== undefined) {
      items.push(tailItem);
      prevWasWork = tailItem.row.kind === "work";
    }

    const nextWaiting: TranscriptItem[] = [];
    for (const row of waitingRows(source)) {
      const item = resolveItem(row, prevWasWork);
      nextWaiting.push(item);
      items.push(item);
      prevWasWork = row.kind === "work";
    }
    for (const oldItem of prevWaiting) {
      if (!sliceContainsId(nextWaiting, oldItem.messageId)) stale.push(oldItem);
    }
    prevWaiting = nextWaiting;

    if (stale.length > 0) {
      const activeSet = stale.length > 4 ? new Set(items) : undefined;
      for (let i = 0; i < stale.length; i += 1) {
        const oldItem = stale[i];
        if (
          oldItem !== undefined &&
          previous.get(oldItem.messageId) === oldItem &&
          (activeSet !== undefined ? !activeSet.has(oldItem) : !items.includes(oldItem))
        ) {
          previous.delete(oldItem.messageId);
        }
      }
    }

    return items;
  };
}
