import type { Message, MessageId, SessionId, SessionView } from "@nyte-ai/sdk";
import {
  showsAnswer,
  showsReport,
  showsThinking,
  showsTool,
} from "@nyte-ai/plugin/client/presentation";
import type {
  failureNotice,
  TextMessage,
  ToolMessage,
  UserMessage,
} from "@nyte-ai/plugin/client/presentation";
import type { ToolCallDensity } from "../../preferences/index.ts";
import { awaitedChild } from "../../data/session-activity.ts";
import type { SessionActivity } from "../../data/session-activity.ts";
import type { WatchStore } from "../../data/watch-store.ts";
import type { HeadView } from "@nyte-ai/sdk/client";
import { CHANGES_VISIBLE_FILES } from "../../diff/change-tree.ts";
import { conversationTurns } from "../../chats/index.ts";
import type { TurnMessages } from "../../chats/index.ts";
import { displayTranscriptParts, transcriptSlot } from "./transcript-presentation.ts";
import type {
  StepMessage,
  TranscriptDisplayPart,
  TranscriptSlot,
} from "./transcript-presentation.ts";
import type { Reply } from "./transcript-unread.ts";
import { reasoningHeading } from "./reasoning-heading.ts";

export interface RowLayout {
  readonly key: string;
  readonly group: string | null;
  readonly leads: boolean;
  readonly sticky: boolean;
}

const OUTSIDE = { group: null, leads: true, sticky: false } as const;

export interface StickySpans {
  readonly above: readonly number[];
  readonly ends: ReadonlyMap<number, number>;
  readonly handovers: ReadonlyMap<number, number>;
}

export function stickySpans(rows: readonly RowLayout[]): StickySpans {
  const length = rows.length;
  const above = new Array<number>(length);
  const ends = new Map<number, number>();
  const handovers = new Map<number, number>();
  let sticky = -1;

  for (let index = 0; index < length; index += 1) {
    const row = rows[index];

    if (row === undefined) continue;

    if (row.group === null || row.group !== rows[index - 1]?.group) sticky = -1;

    if (row.sticky && row.group !== null) {
      if (sticky >= 0) handovers.set(sticky, index);
      sticky = index;
    }

    above[index] = sticky;
  }

  let end = length - 1;

  for (let index = length - 1; index >= 0; index -= 1) {
    const row = rows[index];

    if (row === undefined) continue;

    if (row.group === null || row.group !== rows[index + 1]?.group) end = index;

    if (!row.sticky || row.group === null) continue;
    ends.set(index, end);
    end = index - 1;
  }

  return { above, ends, handovers };
}

export interface StickyPrompt {
  readonly index: number;
  readonly top: number;
  readonly height: number;
}

const STICKY_EPSILON = 2;

export function stuckPrompt(
  prompts: readonly StickyPrompt[],
  viewHeight: number,
  handovers: StickySpans["handovers"],
): number | undefined {
  const eligible = prompts.filter((prompt) => prompt.height < viewHeight);
  const atTop = eligible.findLast((prompt) => Math.abs(prompt.top) <= STICKY_EPSILON);

  if (atTop !== undefined) return atTop.index;

  return eligible.find((prompt) => {
    const joining = prompts.find((other) => other.index === handovers.get(prompt.index));

    return prompt.top < 0 && joining !== undefined && joining.top > STICKY_EPSILON;
  })?.index;
}

type Failure = Parameters<typeof failureNotice>[0];

export type TurnItemRow =
  | (RowLayout & { readonly kind: "part"; readonly message: Message })
  | (RowLayout & {
      readonly kind: "step";
      readonly messages: readonly StepMessage[];
      readonly added: number;
      readonly removed: number;
      readonly running: boolean;
    })
  | (RowLayout & { readonly kind: "agents"; readonly messages: readonly ToolMessage[] })
  | (RowLayout & ResponseRow)
  | (RowLayout & { readonly kind: "failure"; readonly failure: Failure });

type ResponseRow = { readonly kind: "response"; readonly messages: readonly TextMessage[] } & (
  | { readonly ended: false }
  | {
      readonly ended: true;
      readonly latest: boolean;
      readonly workedMs: number | undefined;
    }
);

type EarlierRow = RowLayout & { readonly kind: "earlier" };

export const EARLIER_ROW = "earlier:";

export type PromptRow = RowLayout & {
  readonly kind: "prompt";
  readonly message: UserMessage;
  readonly pending: boolean;
  readonly held: boolean;
};

export type TranscriptRow =
  | (RowLayout & { readonly kind: "skeleton" })
  | (RowLayout & { readonly kind: "error" })
  | TurnItemRow
  | EarlierRow
  | PromptRow
  | (RowLayout & { readonly kind: "retry"; readonly message: string })
  | (RowLayout & { readonly kind: "live" } & LiveRowFacts)
  | (RowLayout & {
      readonly kind: "changes";
      readonly state: "pending" | "ready";
      readonly files: SessionView["changes"];
    });

export type LiveRowState = "idle" | "planning" | "grouped";

export interface LivePlanning {
  readonly planning: boolean;
  readonly newest: MessageId | undefined;
  readonly thought: string | undefined;
  readonly awaiting: SessionId | undefined;
}

export interface LiveRowFacts extends LivePlanning {
  readonly state: LiveRowState;
}

export type DividerRow = RowLayout & { readonly kind: "divider" };

const NO_USERS: readonly never[] = [];

function present<T extends UserMessage>(messages: readonly T[]): readonly T[] {
  return messages.length === 0 ? NO_USERS : messages;
}

function runState(view: ProjectedView | undefined) {
  const execution = view?.execution;

  return {
    running: execution !== undefined && execution.kind !== "idle",
    retrying: execution?.kind === "retrying" ? execution.reason : undefined,
  };
}

function readWorking(running: boolean, held: boolean, prompts: readonly UserMessage[]): boolean {
  return (
    running || prompts.some((message) => !held || (!showsReport(message) && !showsAnswer(message)))
  );
}

export function conversationMessages(view: ProjectedView | undefined) {
  const { running } = runState(view);
  const held = view?.reportsHeld ?? false;
  const turns = new Set(view?.turns.map((turn) => turn.id));
  const queue = view?.queue ?? [];

  const prompts = (view?.messages ?? []).filter(
    (message): message is UserMessage => message.kind === "user" && !turns.has(message.turn),
  );

  return {
    running,
    held,
    working: readWorking(running, held, prompts),
    prompts: present(prompts),
    queued: present(queue.filter((message) => message.status.kind === "pending")),
    unsent: present(queue.filter((message) => message.status.kind === "unsent")),
  };
}

function sticksToTop(message: Message): boolean {
  return message.kind === "user" && !showsReport(message) && !showsAnswer(message);
}

function opensTurn(message: UserMessage): boolean {
  const { status } = message;

  return (
    status.kind !== "pending" ||
    (status.schedule.kind !== "joined" && status.schedule.kind !== "attached")
  );
}

function turnRows(
  turn: TurnMessages,
  place: {
    readonly group: string;
    readonly leads: boolean;
    readonly working: boolean;
    readonly retrying: boolean;
    readonly latest: boolean;
  },
) {
  const rows: (TurnItemRow | EarlierRow)[] = [];
  const { state } = turn.info;

  const at = (): Pick<RowLayout, "group" | "leads"> => ({
    group: place.group,
    leads: place.leads && rows.length === 0,
  });

  if (turn.messages.length === 0 && state.kind !== "ended") return rows;
  const display = displayTranscriptParts(turn.messages);
  const stepping = state.kind === "working" && !place.retrying;

  for (const [index, item] of display.entries()) {
    if (item.kind === "part") {
      const { message } = item;

      rows.push({
        kind: "part",
        key: message.kind === "user" ? `prompt:${message.id}` : message.id,
        ...at(),
        sticky: sticksToTop(message),
        message,
      });

      if (turn.clipped && index === 0) {
        rows.push({
          kind: "earlier",
          key: `${EARLIER_ROW}${turn.info.id}`,
          ...at(),
          sticky: false,
        });
      }
      continue;
    }

    const [first] = item.messages;

    if (first === undefined) continue;
    const ends = index === display.length - 1;
    const layout = { ...at(), sticky: false };

    switch (item.kind) {
      case "step":
        rows.push({
          kind: "step",
          key: `step:${first.id}`,
          ...layout,
          messages: item.messages,
          ...stepChanges(item.messages),
          running: ends && place.working && (stepping || item.messages.some(inFlight)),
        });
        break;
      case "agents":
        rows.push({
          kind: "agents",
          key: `agents:${first.id}`,
          ...layout,
          messages: item.messages,
        });
        break;
      case "response":
        rows.push({
          kind: "response",
          key: `response:${first.id}`,
          ...layout,
          messages: item.messages,
          ...(ends && state.kind === "ended"
            ? {
                ended: true,
                latest: place.latest,
                workedMs: workedMs(turn, display, index, first.at),
              }
            : { ended: false }),
        });
        break;
      default: {
        const _exhaustive: never = item;

        return _exhaustive;
      }
    }
  }

  if (state.kind === "ended" && state.end.kind === "failed") {
    rows.push({
      kind: "failure",
      key: `failure:${turn.info.id}`,
      ...at(),
      sticky: false,
      failure: state.end.failure,
    });
  }

  return rows;
}

function stepChanges(messages: readonly StepMessage[]) {
  let added = 0;
  let removed = 0;

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];

    if (
      message !== undefined &&
      showsTool(message) &&
      message.state.phase === "settled" &&
      message.state.changes !== null
    ) {
      added += message.state.changes.added;
      removed += message.state.changes.removed;
    }
  }

  return { added, removed };
}

function inFlight(message: StepMessage): boolean {
  return message.status.kind === "live" || message.status.kind === "waiting";
}

function messageEnd(message: Message): number {
  return message.kind === "part" && message.status.kind === "settled"
    ? message.status.endedAt
    : message.at;
}

function workedMs(
  turn: TurnMessages,
  display: readonly TranscriptDisplayPart[],
  beforeIndex: number,
  replyAt: number,
): number | undefined {
  let hasWork = false;
  let end = replyAt;

  for (let index = 0; index < beforeIndex; index += 1) {
    const item = display[index];

    if (item === undefined) continue;

    if (item.kind === "part") {
      if (item.message.kind === "user") continue;
      hasWork = true;
      const at = messageEnd(item.message);

      if (at > end) end = at;
      continue;
    }

    for (let inner = 0; inner < item.messages.length; inner += 1) {
      const message = item.messages[inner];

      if (message === undefined) continue;
      hasWork = true;
      const at = messageEnd(message);

      if (at > end) end = at;
    }
  }

  if (!hasWork && !turn.clipped) return undefined;
  const ms = end - turn.info.startedAt;

  return ms > 0 ? ms : undefined;
}

export function transcriptRows({
  loading,
  failed,
  turns,
  changes,
  prompts,
  running,
  held,
  retrying,
  live,
}: {
  readonly loading: boolean;
  readonly failed: boolean;
  readonly turns: readonly TurnMessages[];
  readonly changes: SessionView["changes"];
  readonly prompts: readonly UserMessage[];
  readonly running: boolean;
  readonly held: boolean;
  readonly retrying: string | undefined;
  readonly live: LivePlanning;
}): TranscriptRow[] {
  const rows: TranscriptRow[] = [];

  if (loading && turns.length === 0 && prompts.length === 0) {
    rows.push({ kind: "skeleton", key: "row:skeleton", ...OUTSIDE });
  }

  if (failed) rows.push({ kind: "error", key: "row:error", ...OUTSIDE });
  const last = turns.at(-1);
  const working = readWorking(running, held, prompts);
  let group: string | null = null;
  let leads = true;
  let owner: string | undefined;

  for (const turn of turns) {
    if (group === null || turn.info.prompt !== null) {
      group = turn.info.id;
      leads = true;
      owner = turn.info.prompt ?? turn.info.id;
    }

    const own = turnRows(turn, {
      group,
      leads,
      working: working && turn === last,
      retrying: retrying !== undefined,
      latest: turn === last,
    });

    rows.push(...own);

    if (own.length > 0) leads = false;
  }

  for (const message of prompts) {
    if (opensTurn(message)) owner = message.id;
    rows.push({
      kind: "prompt",
      key: `prompt:${message.id}`,
      ...OUTSIDE,
      sticky: sticksToTop(message),
      message,
      pending: running,
      held,
    });
  }

  if (retrying !== undefined) {
    rows.push({ kind: "retry", key: "row:retry", ...OUTSIDE, message: retrying });
  }

  const state: LiveRowState = !working
    ? "idle"
    : rows.some((row) => row.kind === "step" && row.running)
      ? "grouped"
      : "planning";

  rows.push({
    kind: "live",
    key: "row:live",
    ...OUTSIDE,
    state,
    planning: live.planning,
    newest: live.newest,
    thought: state === "grouped" ? undefined : live.thought,
    awaiting: live.awaiting,
  });

  if (owner !== undefined) {
    rows.push({
      kind: "changes",
      key: `changes:${owner}`,
      ...OUTSIDE,
      state: working ? "pending" : "ready",
      files: changes,
    });
  }

  return rows;
}

type ProjectedView = HeadView & { readonly seq: number; readonly activity: SessionActivity };

type SessionState = ReturnType<WatchStore<ProjectedView>["getState"]>;

type ConversationMessages = ReturnType<typeof conversationMessages>;

export interface TranscriptProjector {
  readonly thinking: boolean;
  readonly rows: (state: SessionState) => readonly RowLayout[];
  readonly row: (state: SessionState, key: string) => TranscriptRow | undefined;
  readonly messages: (state: SessionState) => ConversationMessages;
  readonly replies: (state: SessionState) => readonly Reply[];
}

interface Projection {
  readonly state: SessionState;
  readonly layouts: readonly RowLayout[];
  readonly rows: Map<string, TranscriptRow>;
  readonly rowKeys: ReadonlyMap<string, string>;
  readonly messages: ConversationMessages;
  readonly replies: readonly Reply[];
}

function rowMessages(row: TranscriptRow): readonly Message[] {
  switch (row.kind) {
    case "part":
      return [row.message];
    case "step":
    case "agents":
    case "response":
      return row.messages;
    default:
      return [];
  }
}

function sameMessages(first: readonly Message[], second: readonly Message[]): boolean {
  if (first === second) return true;

  if (first.length !== second.length) return false;

  for (let index = 0; index < first.length; index += 1) {
    if (first[index] !== second[index]) return false;
  }

  return true;
}

function sameRow(known: TranscriptRow, row: TranscriptRow): boolean {
  if (
    known.kind !== row.kind ||
    known.key !== row.key ||
    known.group !== row.group ||
    known.leads !== row.leads ||
    known.sticky !== row.sticky
  ) {
    return false;
  }

  switch (known.kind) {
    case "skeleton":
    case "error":
    case "earlier":
      return true;
    case "part":
      return row.kind === "part" && known.message === row.message;
    case "step":
      return (
        row.kind === "step" &&
        known.added === row.added &&
        known.removed === row.removed &&
        known.running === row.running &&
        sameMessages(known.messages, row.messages)
      );
    case "agents":
      return row.kind === "agents" && sameMessages(known.messages, row.messages);
    case "response":
      if (row.kind !== "response" || known.ended !== row.ended) return false;

      if (known.ended && row.ended) {
        if (known.latest !== row.latest || known.workedMs !== row.workedMs) return false;
      }

      return sameMessages(known.messages, row.messages);
    case "failure":
      return row.kind === "failure" && known.failure === row.failure;
    case "prompt":
      return (
        row.kind === "prompt" &&
        known.message === row.message &&
        known.pending === row.pending &&
        known.held === row.held
      );
    case "retry":
      return row.kind === "retry" && known.message === row.message;
    case "live":
      return (
        row.kind === "live" &&
        known.state === row.state &&
        known.planning === row.planning &&
        known.newest === row.newest &&
        known.thought === row.thought &&
        known.awaiting === row.awaiting
      );
    case "changes":
      return row.kind === "changes" && known.state === row.state && known.files === row.files;
    default: {
      const _exhaustive: never = known;

      return _exhaustive;
    }
  }
}

function project(
  state: SessionState,
  previous: Projection | undefined,
  thinking: boolean,
): Projection {
  const view = state.value;
  const fresh = conversationMessages(view);
  const kept = previous?.messages;

  const messages =
    kept !== undefined &&
    kept.running === fresh.running &&
    kept.held === fresh.held &&
    kept.prompts === fresh.prompts &&
    kept.queued === fresh.queued &&
    kept.unsent === fresh.unsent
      ? kept
      : fresh;

  const rows = transcriptRows({
    loading: view === undefined && state.error === undefined,
    failed: state.error !== undefined,
    turns:
      view === undefined
        ? []
        : conversationTurns(view).map((turn) =>
            thinking
              ? turn
              : { ...turn, messages: turn.messages.filter((message) => !showsThinking(message)) },
          ),
    changes: view?.changes ?? [],
    prompts: messages.prompts,
    running: messages.running,
    held: messages.held,
    retrying: runState(view).retrying,
    live: livePlanning(view, thinking),
  }).map((row) => {
    const known = previous?.rows.get(row.key);

    return known !== undefined && sameRow(known, row) ? known : row;
  });

  const layouts = rows.map(({ key, group, leads, sticky }) => ({
    key,
    group,
    leads,
    sticky,
  }));

  const known = previous?.layouts;

  const unchanged =
    known?.length === layouts.length &&
    layouts.every((layout, index) => {
      const other = known[index];

      return (
        other !== undefined &&
        layout.key === other.key &&
        layout.group === other.group &&
        layout.leads === other.leads &&
        layout.sticky === other.sticky
      );
    });

  const rowKeys = new Map<string, string>();
  const rowMap = new Map<string, TranscriptRow>();

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];

    if (row === undefined) continue;
    rowMap.set(row.key, row);

    if (row.kind === "part") {
      rowKeys.set(row.message.id, row.key);
    } else if (row.kind === "step" || row.kind === "agents" || row.kind === "response") {
      for (let inner = 0; inner < row.messages.length; inner += 1) {
        const message = row.messages[inner];

        if (message !== undefined) rowKeys.set(message.id, row.key);
      }
    }
  }

  const replies = rows.flatMap((row) =>
    row.kind === "response"
      ? row.messages.map((message) => ({ id: message.id, at: message.at, row: row.key }))
      : [],
  );

  const shown = previous?.replies;

  return {
    state,
    layouts: unchanged ? known : layouts,
    rows: rowMap,
    rowKeys,
    messages,
    replies:
      shown?.length === replies.length &&
      replies.every(
        (reply, index) => reply.id === shown[index]?.id && reply.row === shown[index].row,
      )
        ? shown
        : replies,
  };
}

export function dividerKey(reply: Reply): string {
  return `unread-divider:${reply.id}`;
}

export function withDivider(
  rows: readonly RowLayout[],
  reply: Reply | undefined,
): readonly (RowLayout | DividerRow)[] {
  const at = reply === undefined ? -1 : rows.findIndex((row) => row.key === reply.row);
  const next = rows[at];

  if (reply === undefined || next === undefined) return rows;

  const divider: DividerRow = {
    kind: "divider",
    key: dividerKey(reply),
    group: next.group,
    leads: false,
    sticky: false,
  };

  return [...rows.slice(0, at), divider, ...rows.slice(at)];
}

function replaced<T extends Message>(messages: readonly T[], message: T): readonly T[] {
  return messages.map((known) => (known.id === message.id ? message : known));
}

function withMessage(row: TranscriptRow, slot: TranscriptSlot): TranscriptRow | undefined {
  if (slot.kind === "await" || slot.kind === "blank") return undefined;

  switch (row.kind) {
    case "part":
      return { ...row, message: slot.message };
    case "step":
      if (slot.kind !== "step") return undefined;
      const messages = replaced(row.messages, slot.message);

      return { ...row, messages, ...stepChanges(messages) };
    case "agents":
      return slot.kind === "agents"
        ? { ...row, messages: replaced(row.messages, slot.message) }
        : undefined;
    case "response":
      return slot.kind === "response"
        ? { ...row, messages: replaced(row.messages, slot.message) }
        : undefined;
    default:
      return undefined;
  }
}

function livePlanning(view: ProjectedView | undefined, thinking: boolean): LivePlanning {
  return {
    planning: view?.execution.kind === "live" && view.activity.kind === "idle",
    newest: view?.messages.at(-1)?.id,
    thought:
      thinking || view?.activity.kind !== "thinking" ? undefined : thoughtLabel(view.messages),
    awaiting: awaitedChild(view?.activity),
  };
}

function thoughtLabel(messages: readonly Message[]): string {
  const thought = messages.findLast(showsThinking);

  return (
    (thought === undefined ? undefined : reasoningHeading(thought.state.markdown).title) ??
    "Thinking"
  );
}

function withPlanning(
  row: Extract<TranscriptRow, { readonly kind: "live" }>,
  live: LivePlanning,
): Extract<TranscriptRow, { readonly kind: "live" }> {
  const thought = row.state === "grouped" ? undefined : live.thought;

  return row.planning === live.planning &&
    row.newest === live.newest &&
    row.thought === thought &&
    row.awaiting === live.awaiting
    ? row
    : { ...row, planning: live.planning, newest: live.newest, thought, awaiting: live.awaiting };
}

function streamed(
  previous: Projection,
  state: SessionState,
  thinking: boolean,
): Projection | undefined {
  const before = previous.state.value;
  const after = state.value;

  if (
    before === undefined ||
    after === undefined ||
    state.error !== previous.state.error ||
    after.seq < before.seq ||
    after.turns !== before.turns ||
    after.leadingPrompt !== before.leadingPrompt ||
    after.changes !== before.changes ||
    after.queue !== before.queue ||
    after.reportsHeld !== before.reportsHeld ||
    after.messages.length !== before.messages.length
  ) {
    return undefined;
  }

  const run = runState(before);
  const next = runState(after);

  if (run.running !== next.running || run.retrying !== next.retrying) return undefined;

  let changedKey: string | undefined;
  let changedRow: TranscriptRow | undefined;
  let changed: Map<string, TranscriptRow> | undefined;

  const afterMessages = after.messages;
  const beforeMessages = before.messages;

  for (let index = 0; index < afterMessages.length; index += 1) {
    const message = afterMessages[index];
    const known = beforeMessages[index];

    if (message === known || message === undefined) continue;

    if (
      known?.kind !== "part" ||
      message.kind !== "part" ||
      message.id !== known.id ||
      message.turn !== known.turn ||
      message.status.kind !== known.status.kind
    ) {
      return undefined;
    }
    const slot = transcriptSlot(message);

    if (slot.kind !== transcriptSlot(known).kind) return undefined;
    const key = previous.rowKeys.get(message.id);

    if (key === undefined) continue;

    const row =
      changed !== undefined
        ? (changed.get(key) ?? previous.rows.get(key))
        : changedKey === key
          ? changedRow
          : previous.rows.get(key);

    const updated = row === undefined ? undefined : withMessage(row, slot);

    if (updated === undefined) return undefined;

    if (changed !== undefined) {
      changed.set(key, updated);
    } else if (changedKey === undefined || changedKey === key) {
      changedKey = key;
      changedRow = updated;
    } else {
      changed = new Map<string, TranscriptRow>();

      if (changedRow !== undefined) changed.set(changedKey, changedRow);
      changed.set(key, updated);
    }
  }

  const live = previous.rows.get("row:live");

  if (live?.kind === "live") {
    const planned = withPlanning(live, livePlanning(after, thinking));

    if (planned !== live) {
      if (changed !== undefined) {
        changed.set(live.key, planned);
      } else if (changedKey === undefined) {
        changedKey = live.key;
        changedRow = planned;
      } else {
        changed = new Map<string, TranscriptRow>();

        if (changedRow !== undefined) changed.set(changedKey, changedRow);
        changed.set(live.key, planned);
      }
    }
  }

  if (changed !== undefined) {
    for (const [key, row] of changed) previous.rows.set(key, row);
  } else if (changedKey !== undefined && changedRow !== undefined) {
    previous.rows.set(changedKey, changedRow);
  }

  return { ...previous, state };
}

export function transcriptProjector({
  thinking,
}: {
  readonly thinking: boolean;
}): TranscriptProjector {
  let projection: Projection | undefined;

  const sync = (state: SessionState): Projection => {
    if (projection?.state === state) return projection;
    projection =
      (projection === undefined ? undefined : streamed(projection, state, thinking)) ??
      project(state, projection, thinking);

    return projection;
  };

  return {
    thinking,
    rows: (state) => sync(state).layouts,
    row: (state, key) => sync(state).rows.get(key),
    messages: (state) => sync(state).messages,
    replies: (state) => sync(state).replies,
  };
}

const USER_ROW_ESTIMATE = 76;

const PART_ROW_ESTIMATE = 32;

const STEP_GROUP_ESTIMATE = {
  compact: 64,
  balanced: 140,
  detailed: 240,
} as const satisfies Record<ToolCallDensity, number>;

const AGENTS_BASE_ESTIMATE = 8;

const AGENTS_HEADER_ESTIMATE = 24;

const AGENTS_ROW_ESTIMATE = 62;

const PROSE_BASE_ESTIMATE = 40;

const PROSE_LINE_HEIGHT = 24;

const PROSE_CHARS_PER_LINE = 90;

const REPLY_ACTIONS_ESTIMATE = 32;

const WORKED_LINE_ESTIMATE = 30;

const CHANGES_CARD_BASE_ESTIMATE = 56;

const CHANGES_CARD_ROW_ESTIMATE = 30;

const BANNER_ESTIMATE = 28;

const SKELETON_ESTIMATE = 240;

const ESTIMATE_FONT_SIZE = 13;

export function estimateRowSize(
  row: TranscriptRow | DividerRow | undefined,
  density: ToolCallDensity,
  uiFontSize: number,
): number {
  const scale = uiFontSize / ESTIMATE_FONT_SIZE;

  return scale * rowEstimate(row, density, scale);
}

function rowEstimate(
  row: TranscriptRow | DividerRow | undefined,
  density: ToolCallDensity,
  scale: number,
): number {
  if (row === undefined) return 0;

  switch (row.kind) {
    case "skeleton":
      return SKELETON_ESTIMATE;
    case "error":
    case "retry":
    case "failure":
    case "earlier":
    case "divider":
      return BANNER_ESTIMATE;
    case "prompt":
      return USER_ROW_ESTIMATE;
    case "live":
      return 0;
    case "part":
      return row.message.kind === "user" ? USER_ROW_ESTIMATE : PART_ROW_ESTIMATE;
    case "step":
      return STEP_GROUP_ESTIMATE[density];
    case "agents":
      return (
        AGENTS_BASE_ESTIMATE +
        (row.messages.length > 1 ? AGENTS_HEADER_ESTIMATE : 0) +
        AGENTS_ROW_ESTIMATE * row.messages.length
      );
    case "response": {
      const prose = row.messages.reduce(
        (length, message) => length + message.state.markdown.length,
        0,
      );

      const ended = row.ended
        ? REPLY_ACTIONS_ESTIMATE + (row.workedMs === undefined ? 0 : WORKED_LINE_ESTIMATE)
        : 0;

      return (
        ended +
        PROSE_BASE_ESTIMATE +
        PROSE_LINE_HEIGHT * Math.ceil((prose * scale) / PROSE_CHARS_PER_LINE)
      );
    }

    case "changes":
      return row.state === "ready" && row.files.length === 0
        ? 0
        : CHANGES_CARD_BASE_ESTIMATE + CHANGES_CARD_ROW_ESTIMATE * CHANGES_VISIBLE_FILES;
    default: {
      const _exhaustive: never = row;

      return _exhaustive;
    }
  }
}
