import type {
  CanvasDraftView,
  CanvasView,
  ChatsLive,
  ChatsLiveItem,
  ChatsRetry,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsWaiting,
  IdChat,
  IdEntry,
  StoreEnd,
  StoreJob,
  StoreModel,
} from "../server/client.ts";
import { cachedIndex } from "./cached-index.ts";
import { parseTimestampMs } from "./format.ts";
import { partKeys } from "./part-keys.ts";
import type { Reply } from "./transcript-unread.ts";
import { turnGroups } from "./turn-groups.ts";
import type { TurnGroup } from "./turn-groups.ts";
import { partKey, runState, turnParts } from "./step-parts.ts";
import type { RunState, TurnPart } from "./step-parts.ts";

export type TurnSteps =
  | { readonly status: "ready"; readonly data: { readonly steps: readonly ChatsStep[] } }
  | { readonly status: "idle" | "loading" | "error" };

export interface LiveRowFacts {
  readonly grouped: boolean;
  readonly planning: boolean;
  readonly writing: boolean;
  readonly newest: string;
  readonly waiting: string | undefined;
}

export type MessageSource =
  | { readonly kind: "owner" }
  | { readonly kind: "agent"; readonly model: StoreModel | undefined }
  | { readonly kind: "report"; readonly from: IdChat; readonly end: StoreEnd | undefined }
  | { readonly kind: "job"; readonly command: string; readonly end: StoreEnd | undefined }
  | { readonly kind: "answer"; readonly question: string };

export function messageSource(
  message: Pick<ChatsTurn, "from" | "end" | "job" | "answers" | "sent_by">,
): MessageSource {
  if (message.from !== undefined) return { kind: "report", from: message.from, end: message.end };

  if (message.job !== undefined) {
    return { kind: "job", command: message.job.command, end: message.end };
  }
  if (message.answers !== undefined) return { kind: "answer", question: message.answers.question };

  if (message.sent_by !== undefined) return { kind: "agent", model: message.sent_by.model };

  return { kind: "owner" };
}

export function jobLine(job: StoreJob, end: StoreEnd | undefined): string {
  const word = end === "completed" ? "finished" : (end ?? "ended");

  return `Job ${word}: ${job.command.split("\n", 1)[0]}`;
}

export interface TurnView {
  readonly turn: ChatsTurn;
  readonly source: MessageSource;
  readonly joins: boolean;
  readonly latest: boolean;
  readonly run: ChatsRunView | undefined;
  readonly state: RunState;
  readonly working: boolean;
  readonly loaded: boolean;
  readonly parts: readonly TurnPart[];
  readonly groups: readonly TurnGroup[];
  readonly reply: ResponseGroup | undefined;
  readonly workedMs: number | undefined;
  readonly replies: readonly Reply[];
  readonly retry: ChatsRetry | undefined;
  readonly live: LiveRowFacts;
  readonly lastOfRun: boolean;
}

export interface TranscriptInput {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly work: ReadonlyMap<IdEntry, TurnSteps>;
  readonly live: ChatsLive | undefined;
  readonly canvases?: ReadonlyMap<string, CanvasView>;
  readonly drafts?: ReadonlyMap<string, CanvasDraftView>;
  readonly whole?: ReadonlyMap<string, string>;
}

export const STOPPING_LABEL = "Stopping…";

export function waitingLabel(
  waiting: ChatsWaiting | undefined,
  shown: ReadonlySet<string>,
): string | undefined {
  switch (waiting?.on) {
    case "owner":
      return "Waiting for your answer";
    case "subagent":
      return waiting.chat !== undefined && shown.has(waiting.chat)
        ? undefined
        : `Waiting on ${waiting.title ?? "subagent"}`;
    case undefined:
      return undefined;
  }
}

type ResponseGroup = Extract<TurnGroup, { readonly kind: "response" }>;

export function turnGroupKey(group: TurnGroup): string {
  if (group.kind === "part") return partKey(group.part);
  const [first] = group.parts;

  return `${group.kind}:${first === undefined ? "" : partKey(first)}`;
}

function runningTasks(parts: readonly TurnPart[]): ReadonlySet<string> {
  const tasks = new Set<string>();
  for (const part of parts) {
    if (
      part.kind === "tool" &&
      part.phase === "running" &&
      part.class.kind === "delegate" &&
      part.class.role === "task" &&
      part.class.child !== null
    ) {
      tasks.add(part.class.child);
    }
  }
  return tasks;
}

const EMPTY_STEPS: readonly ChatsStep[] = [];
const EMPTY_LIVE: readonly ChatsLiveItem[] = [];
const EMPTY_PARTS: readonly TurnPart[] = [];
const EMPTY_TASKS: ReadonlySet<string> = new Set();

const indexRuns = cachedIndex((run: ChatsRunView) => run.id);

interface TurnInputs {
  readonly turn: ChatsTurn;
  readonly run: ChatsRunView | undefined;
  readonly feedStatus: TurnSteps["status"] | undefined;
  readonly steps: readonly ChatsStep[] | undefined;
  readonly latest: boolean;
  readonly joins: boolean;
  readonly lastOfRun: boolean;
  readonly openedAt: number;
  readonly inOpenedWorked: boolean;
  readonly live: ChatsLive | undefined;
  readonly drafts: ReadonlyMap<string, CanvasDraftView> | undefined;
}

interface TurnRecord extends TurnInputs {
  readonly outOpenedWorked: boolean;
  readonly view: TurnView;
}

interface Transcript {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly work: ReadonlyMap<IdEntry, TurnSteps>;
  readonly live: ChatsLive | undefined;
  readonly drafts: ReadonlyMap<string, CanvasDraftView> | undefined;
  readonly canvases: ReadonlyMap<string, CanvasView> | undefined;
  readonly whole: ReadonlyMap<string, string> | undefined;
  readonly records: readonly TurnRecord[];
  readonly views: readonly TurnView[];
}

const transcripts = new WeakMap<ChatsTurn, Transcript>();

function buildTurnView(
  inputs: TurnInputs,
  state: RunState,
  canvases: ReadonlyMap<string, CanvasView> | undefined,
  whole: ReadonlyMap<string, string> | undefined,
): TurnRecord {
  const {
    turn,
    run,
    feedStatus,
    steps,
    latest,
    lastOfRun,
    openedAt,
    inOpenedWorked,
    live,
    drafts,
  } = inputs;
  const working = latest && state === "running";
  const liveItems = live?.items ?? EMPTY_LIVE;
  const readySteps = steps ?? EMPTY_STEPS;
  const newest = turn.answer;
  const said =
    newest && readySteps.find((step) => step.kind === "text" && step.entry === newest.id);
  const wentOnAfterIt = working && said !== undefined && liveItems.length > 0;
  const answer = wentOnAfterIt ? undefined : newest;
  const texts =
    wentOnAfterIt && newest !== undefined && said.clipped !== undefined
      ? new Map(whole).set(said.key, whole?.get(newest.id) ?? newest.text)
      : whole;
  const parts =
    steps !== undefined
      ? turnParts({
          steps: readySteps,
          live: !working
            ? EMPTY_LIVE
            : answer !== undefined && said === undefined
              ? liveItems.filter((item) => item.kind !== "text")
              : liveItems,
          answer: answer?.id,
          run: state,
          canvases,
          drafts,
          turn: turn.id,
          whole: texts,
        })
      : EMPTY_PARTS;
  const groups = turnGroups(parts);
  let reply: ResponseGroup | undefined;
  if (answer !== undefined) {
    const keys = steps === undefined ? undefined : partKeys(turn.id, readySteps);
    reply = {
      kind: "response",
      parts: [
        {
          id: answer.id,
          key:
            keys === undefined
              ? undefined
              : said === undefined
                ? keys.live("text", 0)
                : keys.saved.get(said.key),
          at: parseTimestampMs(answer.created_at),
          live: false,
          kind: "text",
          markdown: whole?.get(answer.id) ?? answer.text,
        },
      ],
    };
  }

  const hasWork = parts.length > 0 || (turn.work.calls ?? 0) > 0 || (turn.work.steps ?? 0) > 1;
  const outOpenedWorked = inOpenedWorked || hasWork;

  let workedMs: number | undefined;
  if (answer !== undefined && lastOfRun && state !== "running" && outOpenedWorked) {
    let maxAt = parseTimestampMs(said?.started_at ?? answer.created_at);
    for (const part of parts) maxAt = Math.max(maxAt, part.endedAt ?? part.at);
    const startedAt = parseTimestampMs(run?.created_at ?? turn.created_at);
    const diff = maxAt - (startedAt < maxAt ? Math.max(openedAt, startedAt) : openedAt);
    if (diff > 0) workedMs = diff;
  }

  const retry = working ? run?.retry : undefined;
  let calling = false;
  let writing = false;
  let streamed = 0;
  if (working) {
    for (const part of parts) {
      if (part.kind === "tool") calling ||= part.phase === "running";
      else if (part.kind !== "canvas") writing ||= part.live;
    }
    for (const item of liveItems) streamed += (item.offset ?? 0) + item.text.length;
  }

  const replies: Reply[] = [];
  for (const group of groups) {
    if (group.kind !== "response") continue;
    const row = turnGroupKey(group);
    for (const text of group.parts) {
      replies.push({ id: text.id, at: Number(text.step?.sequence), row });
    }
  }
  if (answer !== undefined) {
    replies.push({
      id: answer.id,
      at: Number(answer.sequence),
      row: `answer:${answer.id}`,
    });
  }

  const view: TurnView = {
    turn,
    source: messageSource(turn),
    joins: inputs.joins,
    latest,
    run,
    state,
    working,
    loaded: feedStatus === "ready" || feedStatus === "error",
    parts,
    groups,
    reply,
    workedMs,
    replies,
    retry,
    lastOfRun,
    live: {
      grouped:
        working && groups.at(-1)?.kind === "step" && (retry === undefined || calling || writing),
      planning: working && retry === undefined && !calling,
      writing,
      newest: `${parts.at(-1)?.id ?? ""}@${String(streamed)}`,
      waiting:
        working && (run?.status === "stopping" || run?.status === "unresponsive")
          ? STOPPING_LABEL
          : working && run?.waiting !== undefined
            ? waitingLabel(
                run.waiting,
                run.waiting.on === "subagent" ? runningTasks(parts) : EMPTY_TASKS,
              )
            : undefined,
    },
  };

  return { ...inputs, outOpenedWorked, view };
}

export function transcriptTurns({
  turns,
  runs,
  work,
  live,
  drafts,
  canvases,
  whole,
}: TranscriptInput): readonly TurnView[] {
  const count = turns.length;

  let offset = 0;
  let found: Transcript | undefined;
  for (const turn of turns) {
    found = transcripts.get(turn);
    if (found !== undefined) break;
    offset += 1;
  }
  const last =
    found !== undefined && found.canvases === canvases && found.whole === whole ? found : undefined;
  const sameRuns =
    last !== undefined &&
    (last.runs === runs ||
      (last.runs.length === runs.length && runs.every((run, i) => run === last.runs[i])));
  const shownRuns = sameRuns ? last.runs : runs;
  const sameWork = last !== undefined && last.work === work;

  let start = 0;
  if (sameRuns && offset === 0) {
    const limit = Math.min(count, last.turns.length);
    let same = sameWork && turns === last.turns ? limit : 0;
    while (same < limit) {
      const turn = turns[same];
      if (turn === undefined || turn !== last.turns[same]) break;
      if (!sameWork) {
        const feed = work.get(turn.id);
        const record = last.records[same];
        const steps = feed?.status === "ready" ? feed.data.steps : undefined;
        if (feed?.status !== record?.feedStatus || steps !== record?.steps) break;
      }
      same += 1;
    }
    start = same === count && count === last.turns.length ? count : Math.max(0, same - 1);
    if (start === count && (live !== last.live || drafts !== last.drafts)) start = count - 1;

    if (start === count) {
      const first = turns[0];
      if (first !== undefined && (!sameWork || turns !== last.turns)) {
        transcripts.set(first, { ...last, turns, work });
      }
      return last.views;
    }
  }

  const records = last === undefined || start === 0 ? [] : last.records.slice(0, start);
  const views = last === undefined || start === 0 ? [] : last.views.slice(0, start);
  const runsById = indexRuns(shownRuns);
  const before = records[start - 1];
  let openedAt = before?.openedAt ?? 0;
  let openedWorked = before?.outOpenedWorked ?? false;
  let rebuilt = false;

  for (let index = start; index < count; index++) {
    const turn = turns[index];
    if (turn === undefined) continue;
    const latest = index === count - 1;
    const run = runsById.get(turn.run);
    const state = runState(run);
    const working = latest && state === "running";
    const feed = work.get(turn.id);
    const feedStatus = feed?.status;
    const steps = feed?.status === "ready" ? feed.data.steps : undefined;
    const joins = index > 0 && turns[index - 1]?.run === turn.run;
    const lastOfRun = index === count - 1 || turns[index + 1]?.run !== turn.run;

    const prior = last?.records[index - offset];
    if (
      prior !== undefined &&
      prior.turn === turn &&
      prior.run === run &&
      prior.feedStatus === feedStatus &&
      prior.steps === steps &&
      prior.latest === latest &&
      prior.joins === joins &&
      prior.lastOfRun === lastOfRun &&
      (!joins || (prior.openedAt === openedAt && prior.inOpenedWorked === openedWorked)) &&
      (!working || (prior.live === live && prior.drafts === drafts))
    ) {
      openedAt = prior.openedAt;
      openedWorked = prior.outOpenedWorked;
      records.push(prior);
      views.push(prior.view);
      continue;
    }

    const record = buildTurnView(
      {
        turn,
        run,
        feedStatus,
        steps,
        latest,
        joins,
        lastOfRun,
        openedAt: joins ? openedAt : parseTimestampMs(turn.created_at),
        inOpenedWorked: joins && openedWorked,
        live: working ? live : undefined,
        drafts: working ? drafts : undefined,
      },
      state,
      canvases,
      whole,
    );
    openedAt = record.openedAt;
    openedWorked = record.outOpenedWorked;
    records.push(record);
    views.push(record.view);
    rebuilt = true;
  }

  const shown = !rebuilt && offset === 0 && last?.views.length === count ? last.views : views;

  const first = turns[0];
  if (first !== undefined) {
    const moved = found?.turns[0];
    if (moved !== undefined && moved !== first) transcripts.delete(moved);
    transcripts.set(first, {
      turns,
      runs: shownRuns,
      work,
      live,
      drafts,
      canvases,
      whole,
      records,
      views: shown,
    });
  }

  return shown;
}

export interface PromptSpan {
  readonly id: IdEntry;
  readonly joins: boolean;
  readonly turns: readonly TurnView[];
}

export function promptSpans(views: readonly TurnView[]): readonly PromptSpan[] {
  const spans: { readonly id: IdEntry; readonly joins: boolean; readonly turns: TurnView[] }[] = [];

  for (const view of views) {
    const open = spans.at(-1);
    const { kind } = view.source;

    if (open !== undefined && view.joins && kind !== "owner" && kind !== "agent") {
      open.turns.push(view);
    } else {
      spans.push({ id: view.turn.id, joins: view.joins, turns: [view] });
    }
  }

  return spans;
}
