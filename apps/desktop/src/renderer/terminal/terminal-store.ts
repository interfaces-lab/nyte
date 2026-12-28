import type { IdTerminal } from "@nyte-ai/sdk/server";
import { first, ServerError } from "@nyte-ai/sdk/server";
import { DATA_PATH, TERMINAL_SUBPROTOCOL, TerminalLane } from "@nyte-ai/sdk/server/terminal";
import type { LanePosition, TerminalFrame } from "@nyte-ai/sdk/server/terminal";
import { toast } from "@nyte-ai/ui/toast";
import { useSyncExternalStore } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import type { WorkbenchTabId } from "../workbench/model.ts";
import { holdsTerminal, LANE_RESET } from "./holds-terminal.ts";
import { createTerminalReader } from "./terminal-output.ts";
import type { OscNotice } from "./terminal-notifications.ts";
import type { ProgramRecord } from "./terminal-program-status.ts";
import type { TerminalHost } from "./terminal-host.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { listenerSet } from "../lib/listener-set.ts";

type ShellTerminalState =
  | { readonly kind: "starting" }
  | { readonly kind: "running" }
  | { readonly kind: "lost" }
  | { readonly kind: "exited"; readonly exitCode: number | null }
  | { readonly kind: "failed"; readonly message: string };

type JobTerminalState =
  | { readonly kind: "running" }
  | { readonly kind: "exited"; readonly exitCode: number | null };

type TerminalRenderingState =
  | { readonly kind: "ready" }
  | { readonly kind: "failed"; readonly message: string };

type TerminalStreamState =
  | { readonly kind: "connecting" }
  | { readonly kind: "connected" }
  | { readonly kind: "failed"; readonly message: string };

export interface TerminalSize {
  readonly columns: number;
  readonly rows: number;
  readonly yours: boolean;
  readonly owner: string;
  readonly settled: boolean;
}

interface TerminalTabFields {
  readonly id: WorkbenchTabId;
  readonly terminal: IdTerminal;
  readonly title: string;
  readonly name: string | undefined;
  readonly cwd: string;
  readonly program: readonly ProgramRecord[];
  readonly size: TerminalSize | undefined;
}

interface ShellTerminalTab extends TerminalTabFields {
  readonly kind: "shell";
  readonly state: ShellTerminalState;
}

interface JobTerminalTab extends TerminalTabFields {
  readonly kind: "job";
  readonly state: JobTerminalState;
  readonly rendering: TerminalRenderingState;
  readonly stream: TerminalStreamState;
}

export type TerminalTab = ShellTerminalTab | JobTerminalTab;

export interface TerminalOutput {
  restore(snapshot: Uint8Array, size: number): void;
  backfill(bytes: Uint8Array): void;
  write(data: Uint8Array): void;
  size(columns: number, rows: number): void;
  update(tab: TerminalTab): void;
  visible(): boolean;
  dispose(): void;
}

type OutputOp =
  | { readonly kind: "restore"; readonly snapshot: Uint8Array; readonly size: number }
  | { readonly kind: "backfill"; readonly bytes: Uint8Array }
  | { readonly kind: "write"; readonly data: Uint8Array }
  | { readonly kind: "size"; readonly columns: number; readonly rows: number };

interface Feed {
  readonly host: TerminalHost;
  readonly terminal: IdTerminal;
  readonly shell: boolean;
  readonly reader: ReturnType<typeof createTerminalReader>;
  readonly printed: string[];
  printedHead: number;
  length: number;
  lane: TerminalLane | undefined;
  ready: boolean;
  position: LanePosition | undefined;
  decoder: TextDecoder;
  fitted: { readonly columns: number; readonly rows: number } | undefined;
  retry: ReturnType<typeof setTimeout> | undefined;
  wait: number;
  exited: boolean;
  closed: boolean;
  writes: Promise<void>;
  unsent: Uint8Array[] | undefined;
}

interface TerminalSnapshot {
  readonly tabs: ReadonlyMap<WorkbenchTabId, TerminalTab>;
}

const UNTITLED = "Terminal";

const KEPT_OUTPUT = 64 * 1024;

const RETRY_FIRST_MS = 250;

const START_AGAIN_MS = [0, 250, 500, 1000, 2000, 4000];

const RETRY_MOST_MS = 5000;

const TERMINAL_NOTICE_LIMITS = { title: 256, body: 1024 } as const;

const encoder = new TextEncoder();

let snapshot: TerminalSnapshot = { tabs: new Map() };

const listeners = listenerSet();

const output = new Map<WorkbenchTabId, TerminalOutput>();

const queued = new Map<WorkbenchTabId, OutputOp[]>();

const feeds = new Map<WorkbenchTabId, Feed>();

const typedAhead = new Map<WorkbenchTabId, Uint8Array[]>();

const creating = new Map<WorkbenchTabId, Promise<void>>();

function publish(tabs: ReadonlyMap<WorkbenchTabId, TerminalTab>): void {
  snapshot = { tabs };

  listeners.notify();
}

function update(id: WorkbenchTabId, change: (tab: TerminalTab) => TerminalTab): void {
  const tab = snapshot.tabs.get(id);

  if (tab === undefined) return;
  const next = change(tab);

  if (next === tab) return;
  output.get(id)?.update(next);
  publish(new Map(snapshot.tabs).set(id, next));
}

function updateShell(id: WorkbenchTabId, state: ShellTerminalState): void {
  update(id, (tab) => (tab.kind === "job" ? tab : { ...tab, state }));
}

function updateJob(id: WorkbenchTabId, state: JobTerminalState): void {
  update(id, (tab) => (tab.kind === "job" ? { ...tab, state } : tab));
}

function updateStream(id: WorkbenchTabId, stream: TerminalStreamState): void {
  update(id, (tab) => (tab.kind === "job" ? { ...tab, stream } : tab));
}

function updateProgram(id: WorkbenchTabId, program: readonly ProgramRecord[]): void {
  update(id, (tab) => (tab.program === program ? tab : { ...tab, program }));
}

function getSnapshot(): TerminalSnapshot {
  return snapshot;
}

export function useTerminalRuntime(): ReadonlyMap<WorkbenchTabId, TerminalTab> {
  return useSyncExternalStore(listeners.subscribe, getSnapshot, getSnapshot).tabs;
}

export const subscribeTerminals = listeners.subscribe;

export function getTerminal(id: WorkbenchTabId): TerminalTab | undefined {
  return snapshot.tabs.get(id);
}

export function terminalLabel(tab: TerminalTab): string {
  return tab.name ?? tab.title;
}

async function readName(
  id: WorkbenchTabId,
  host: TerminalHost,
  terminal: IdTerminal,
): Promise<void> {
  const listed = await first(host.connection, "terminals.watch", {});
  const entry = listed.terminals.find((candidate) => candidate.id === terminal);
  const name = entry?.title;

  update(id, (tab) => {
    const title = tab.title === UNTITLED && tab.kind === "job" ? entry?.command : undefined;

    return tab.name === name && title === undefined
      ? tab
      : { ...tab, name, title: title ?? tab.title };
  });
}

function joinPrinted(feed: Feed): string {
  return feed.printedHead === 0
    ? feed.printed.join("")
    : feed.printed.slice(feed.printedHead).join("");
}

export function terminalPrinted(id: WorkbenchTabId): string {
  const feed = feeds.get(id);

  return feed === undefined ? "" : joinPrinted(feed);
}

function keep(feed: Feed, data: string): void {
  feed.printed.push(data);
  feed.length += data.length;

  while (
    feed.printed.length - feed.printedHead > 1 &&
    feed.length - (feed.printed[feed.printedHead]?.length ?? 0) >= KEPT_OUTPUT
  ) {
    feed.length -= feed.printed[feed.printedHead]?.length ?? 0;
    feed.printed[feed.printedHead] = "";
    feed.printedHead += 1;
  }

  if (feed.printedHead >= 64 && feed.printedHead * 2 >= feed.printed.length) {
    feed.printed.splice(0, feed.printedHead);
    feed.printedHead = 0;
  }
}

function forget(feed: Feed): void {
  feed.printed.length = 0;
  feed.printedHead = 0;
  feed.length = 0;
}

function apply(sink: TerminalOutput, op: OutputOp): void {
  switch (op.kind) {
    case "restore":
      sink.restore(op.snapshot, op.size);
      break;
    case "backfill":
      sink.backfill(op.bytes);
      break;
    case "write":
      sink.write(op.data);
      break;
    case "size":
      sink.size(op.columns, op.rows);
      break;
    default: {
      const _exhaustive: never = op;

      return _exhaustive;
    }
  }
}

function send(id: WorkbenchTabId, op: OutputOp): void {
  const sink = output.get(id);

  if (sink !== undefined) {
    apply(sink, op);

    return;
  }

  const waiting = op.kind === "restore" ? [] : (queued.get(id) ?? []);
  waiting.push(op);
  queued.set(id, waiting);
}

export function attachTerminalOutput(id: WorkbenchTabId, sink: TerminalOutput): void {
  output.set(id, sink);

  for (const op of queued.get(id) ?? []) apply(sink, op);
  queued.delete(id);
}

function newFeed(host: TerminalHost, terminal: IdTerminal, shell: boolean): Feed {
  return {
    host,
    terminal,
    shell,
    reader: createTerminalReader(shell ? { kind: "shell", history: "" } : { kind: "job" }),
    printed: [],
    printedHead: 0,
    length: 0,
    lane: undefined,
    ready: false,
    position: undefined,
    decoder: new TextDecoder(),
    fitted: undefined,
    retry: undefined,
    wait: RETRY_FIRST_MS,
    exited: false,
    closed: false,
    writes: Promise.resolve(),
    unsent: undefined,
  };
}

function following(id: WorkbenchTabId, feed: Feed): boolean {
  return !feed.closed && feeds.get(id) === feed;
}

function askSize(feed: Feed, mode: "request" | "take"): void {
  if (!feed.shell || !feed.ready || feed.fitted === undefined) return;
  feed.lane?.want(feed.fitted.columns, feed.fitted.rows, mode);
}

async function connect(id: WorkbenchTabId, feed: Feed): Promise<void> {
  if (!following(id, feed)) return;
  clearTimeout(feed.retry);
  const leaving = feed.lane;
  feed.lane = undefined;
  feed.ready = false;
  let ticket: string;

  try {
    ticket = (
      await feed.host.connection.call(
        "terminals.connect",
        feed.host.connection.supports("terminals.connect", "stream_history")
          ? { stream_history: true }
          : {},
      )
    ).ticket;
  } catch {
    leaving?.close();
    again(id, feed);

    return;
  }

  if (!following(id, feed)) {
    leaving?.close();

    return;
  }

  try {
    follow(id, feed, ticket, leaving);
  } catch {
    leaving?.close();
    again(id, feed);
  }
}

function follow(
  id: WorkbenchTabId,
  feed: Feed,
  ticket: string,
  leaving: TerminalLane | undefined,
): void {
  const socket = feed.host.open(DATA_PATH, TERMINAL_SUBPROTOCOL);
  let closedWith: number | undefined;
  let first = true;
  socket.addEventListener("close", (event) => {
    closedWith = event.code;
  });

  const lane: TerminalLane = new TerminalLane(
    socket,
    {
      ticket,
      terminal: feed.terminal,
      client: id,
      name: feed.host.name,
      ...(feed.position === undefined ? {} : { resume: feed.position }),
    },
    (frame) => {
      if (feed.lane !== lane || !following(id, feed)) return;

      if (first) {
        first = false;
        feed.ready = true;
        feed.wait = RETRY_FIRST_MS;
        askSize(feed, "request");
      }

      receive(id, feed, frame);
    },
    (end) => {
      if (feed.lane !== lane) return;
      feed.position = lane.position;
      feed.lane = undefined;
      feed.ready = false;

      if (!following(id, feed) || end === "exited" || feed.exited) return;

      if (closedWith === LANE_RESET) void afterReset(id, feed);
      else again(id, feed);
    },
  );

  if (leaving !== undefined) lane.takeOver(leaving);
  feed.lane = lane;
}

function again(id: WorkbenchTabId, feed: Feed): void {
  if (!following(id, feed) || feed.exited) return;

  if (feed.shell) updateShell(id, { kind: "lost" });
  else updateStream(id, { kind: "connecting" });
  update(id, (tab) =>
    tab.size === undefined ? tab : { ...tab, size: { ...tab.size, settled: false } },
  );
  clearTimeout(feed.retry);
  feed.retry = setTimeout(() => void connect(id, feed), feed.wait);
  feed.wait = Math.min(feed.wait * 2, RETRY_MOST_MS);
}

async function afterReset(id: WorkbenchTabId, feed: Feed): Promise<void> {
  if (feed.shell) updateShell(id, { kind: "lost" });
  const held = await holdsTerminal(feed.host.connection, feed.terminal).catch(() => true);

  if (!following(id, feed)) return;

  if (held) again(id, feed);
  else gone(id, feed);
}

function gone(id: WorkbenchTabId, feed: Feed): void {
  feed.closed = true;
  updateProgram(id, feed.reader.close());

  if (feed.shell) {
    updateShell(id, { kind: "failed", message: "This terminal was closed on the server." });
  } else {
    updateStream(id, { kind: "failed", message: "The server no longer has this job." });
  }
}

function receive(id: WorkbenchTabId, feed: Feed, frame: TerminalFrame): void {
  switch (frame.type) {
    case "snapshot": {
      feed.decoder = new TextDecoder();
      forget(feed);
      updateProgram(id, feed.reader.gap());
      send(id, { kind: "restore", snapshot: frame.snapshot.slice(), size: frame.size });
      live(id);
      break;
    }

    case "history":
      send(id, { kind: "backfill", bytes: frame.bytes.slice() });
      break;

    case "data": {
      const text = feed.decoder.decode(frame.bytes, { stream: true });
      keep(feed, text);
      send(id, { kind: "write", data: frame.bytes.slice() });
      live(id);
      const status = feed.reader.read(text);
      updateProgram(id, status.records);
      postNotices(id, status.notices);

      if (status.reply !== "") void terminalActions.write(id, encoder.encode(status.reply));
      break;
    }

    case "size": {
      send(id, { kind: "size", columns: frame.columns, rows: frame.rows });
      update(id, (tab) => {
        const settled = frame.answer || tab.size?.settled === true;
        const size = tab.size;

        return size !== undefined &&
          size.columns === frame.columns &&
          size.rows === frame.rows &&
          size.yours === frame.yours &&
          size.owner === frame.name &&
          size.settled === settled
          ? tab
          : {
              ...tab,
              size: {
                columns: frame.columns,
                rows: frame.rows,
                yours: frame.yours,
                owner: frame.name,
                settled,
              },
            };
      });
      live(id);
      break;
    }

    case "exit": {
      feed.exited = true;
      updateProgram(id, feed.reader.close());

      if (feed.shell) updateShell(id, { kind: "exited", exitCode: frame.code });
      else updateJob(id, { kind: "exited", exitCode: frame.code });
      if (feed.shell && frame.code === null) void startAgain(id, feed);
      break;
    }

    default:
      break;
  }
}

async function startAgain(id: WorkbenchTabId, feed: Feed): Promise<void> {
  for (const wait of START_AGAIN_MS) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    const tab = shellTab(id);

    if (!following(id, feed) || tab?.state.kind !== "exited") return;

    try {
      await terminalActions.restart({ id, host: feed.host, folder: tab.cwd });

      return;
    } catch {
      continue;
    }
  }
}

function live(id: WorkbenchTabId): void {
  const tab = getTerminal(id);

  if (tab?.kind === "shell" && tab.state.kind === "lost") updateShell(id, { kind: "running" });

  if (tab?.kind === "job" && tab.stream.kind !== "connected") {
    updateStream(id, { kind: "connected" });
  }
}

function postNotices(id: WorkbenchTabId, notices: readonly OscNotice[]): void {
  if (notices.length === 0) return;
  const tab = getTerminal(id);
  const title = tab === undefined ? "Terminal" : terminalLabel(tab);

  for (const notice of notices) {
    void getShellBridge()
      .notify({
        title: (notice.title ?? title).slice(0, TERMINAL_NOTICE_LIMITS.title),
        body: notice.body.slice(0, TERMINAL_NOTICE_LIMITS.body),
      })
      .catch(() => undefined);
  }
}

function writeFailed(id: WorkbenchTabId, cause: unknown): void {
  if (shellTab(id)?.state.kind !== "running") return;
  toast.add({
    type: "error",
    title: "Couldn't write to terminal",
    id: `terminal-write-${id}`,
    description: errorMessage(cause),
  });
}

function shellTab(id: WorkbenchTabId): ShellTerminalTab | undefined {
  const tab = getTerminal(id);

  return tab?.kind === "shell" ? tab : undefined;
}

function newShellTab(
  id: WorkbenchTabId,
  terminal: IdTerminal,
  folder: string,
  state: ShellTerminalState,
): ShellTerminalTab {
  return {
    id,
    terminal,
    title: UNTITLED,
    name: getTerminal(id)?.name,
    cwd: folder,
    program: [],
    size: getTerminal(id)?.size,
    kind: "shell",
    state,
  };
}

function sendWrite(id: WorkbenchTabId, feed: Feed, data: Uint8Array): Promise<void> {
  if (feed.unsent !== undefined) {
    feed.unsent.push(data);

    return feed.writes;
  }

  const unsent = [data];

  feed.unsent = unsent;
  feed.writes = feed.writes
    .then(() => {
      feed.unsent = undefined;
      const decoder = new TextDecoder();

      return feed.host.connection.call("terminals.write", {
        id: feed.terminal,
        data:
          unsent.map((chunk) => decoder.decode(chunk, { stream: true })).join("") +
          decoder.decode(),
      });
    })
    .then(
      () => undefined,
      (cause: unknown) => writeFailed(id, cause),
    );

  return feed.writes;
}

function startShell(
  id: WorkbenchTabId,
  host: TerminalHost,
  terminal: IdTerminal,
  folder: string,
  fitted?: Feed["fitted"],
): Promise<void> {
  publish(new Map(snapshot.tabs).set(id, newShellTab(id, terminal, folder, { kind: "starting" })));

  const pending = (async () => {
    await host.connection.call("terminals.start", {
      id: terminal,
      folder,
      columns: fitted?.columns ?? 80,
      rows: fitted?.rows ?? 24,
    });

    if (getTerminal(id) === undefined) return;
    void readName(id, host, terminal).catch(() => undefined);
    const feed = newFeed(host, terminal, true);
    feed.fitted = fitted;
    feeds.set(id, feed);
    updateShell(id, { kind: "running" });
    void connect(id, feed);
    const ahead = typedAhead.get(id) ?? [];
    typedAhead.delete(id);

    for (const chunk of ahead) void sendWrite(id, feed, chunk);
  })()
    .catch((cause: unknown) => {
      typedAhead.delete(id);
      const message = errorMessage(cause);
      updateShell(id, { kind: "failed", message });
      toast.add({ type: "error", title: "Couldn't start terminal", description: message });
    })
    .finally(() => creating.delete(id));

  creating.set(id, pending);

  return pending;
}

function disposeOutput(id: WorkbenchTabId): void {
  output.get(id)?.dispose();
  output.delete(id);
  queued.delete(id);
}

function stopFollowing(feed: Feed | undefined): void {
  if (feed === undefined) return;
  feed.closed = true;
  clearTimeout(feed.retry);
  feed.lane?.close();
  feed.lane = undefined;
}

function followJob(tab: JobTerminalTab, host: TerminalHost): void {
  stopFollowing(feeds.get(tab.id));
  const feed = newFeed(host, tab.terminal, false);
  feeds.set(tab.id, feed);
  void connect(tab.id, feed);
}

function remove(id: WorkbenchTabId): void {
  disposeOutput(id);
  creating.delete(id);
  typedAhead.delete(id);
  stopFollowing(feeds.get(id));
  feeds.delete(id);
  const tabs = new Map(snapshot.tabs);
  tabs.delete(id);
  publish(tabs);
}

function ignoreMissing(cause: unknown): void {
  if (!(cause instanceof ServerError && cause.code === "not_found")) throw cause;
}

export const terminalActions = {
  open({
    id,
    host,
    terminal,
    folder,
  }: {
    readonly id: WorkbenchTabId;
    readonly host: TerminalHost;
    readonly terminal: IdTerminal;
    readonly folder: string;
  }): Promise<void> {
    const pending = creating.get(id);

    if (pending !== undefined) return pending;

    if (snapshot.tabs.has(id)) return Promise.resolve();

    return startShell(id, host, terminal, folder);
  },
  openJob({
    id,
    host,
    terminal,
    title = UNTITLED,
  }: {
    readonly id: WorkbenchTabId;
    readonly host: TerminalHost;
    readonly terminal: IdTerminal;
    readonly title?: string;
  }): void {
    const existing = snapshot.tabs.get(id);

    if (existing?.kind === "job") {
      if (existing.title !== title) update(id, (tab) => ({ ...tab, title }));

      return;
    }

    const tab: JobTerminalTab = {
      id,
      terminal,
      title,
      name: undefined,
      cwd: "",
      program: [],
      size: undefined,
      kind: "job",
      state: { kind: "running" },
      rendering: { kind: "ready" },
      stream: { kind: "connecting" },
    };

    publish(new Map(snapshot.tabs).set(id, tab));
    followJob(tab, host);
    void readName(id, host, terminal).catch(() => undefined);
  },
  acknowledge(id: WorkbenchTabId): void {
    const feed = feeds.get(id);

    if (feed !== undefined) updateProgram(id, feed.reader.acknowledge());
  },
  write(id: WorkbenchTabId, data: Uint8Array): Promise<void> {
    const tab = getTerminal(id);
    const feed = feeds.get(id);

    if (tab?.kind === "shell" && tab.state.kind === "starting") {
      typedAhead.set(id, [...(typedAhead.get(id) ?? []), data]);

      return Promise.resolve();
    }

    if (
      tab?.kind !== "shell" ||
      (tab.state.kind !== "running" && tab.state.kind !== "lost") ||
      feed === undefined
    ) {
      return Promise.resolve();
    }

    return sendWrite(id, feed, data);
  },
  resize(id: WorkbenchTabId, columns: number, rows: number): void {
    const feed = feeds.get(id);

    if (feed === undefined) return;

    if (feed.fitted?.columns === columns && feed.fitted.rows === rows) return;
    feed.fitted = { columns, rows };
    askSize(feed, "request");
  },
  claim(id: WorkbenchTabId): void {
    const tab = getTerminal(id);
    const feed = feeds.get(id);

    if (tab?.kind !== "shell" || feed === undefined || tab.size?.yours !== false) return;
    askSize(feed, "take");
  },
  refresh(id: WorkbenchTabId): void {
    const feed = feeds.get(id);

    if (feed === undefined || !following(id, feed) || feed.exited) return;
    feed.position = undefined;
    void connect(id, feed);
  },
  async idle(id: WorkbenchTabId): Promise<boolean> {
    const feed = feeds.get(id);

    if (feed === undefined || feed.exited) return true;
    const listed = await first(feed.host.connection, "terminals.watch", {});
    const terminal = listed.terminals.find((entry) => entry.id === feed.terminal);

    return terminal === undefined || terminal.exit !== undefined || !terminal.busy;
  },
  title(id: WorkbenchTabId, title: string): void {
    const clean = Array.from(title)
      .filter((character) => character.charCodeAt(0) > 31 && character.charCodeAt(0) !== 127)
      .join("")
      .trim()
      .slice(0, 160);

    const tab = getTerminal(id);

    if (tab?.kind !== "shell" || clean === "" || tab.title === clean) return;
    update(id, (current) => (current.kind === "job" ? current : { ...current, title: clean }));
  },
  async rename(id: WorkbenchTabId, title: string): Promise<void> {
    const tab = getTerminal(id);
    const feed = feeds.get(id);

    if (tab === undefined || feed === undefined) return;

    try {
      await feed.host.connection.call("terminals.rename", { id: tab.terminal, title });
      await readName(id, feed.host, tab.terminal);
    } catch (cause: unknown) {
      toast.add({
        type: "error",
        title: "Couldn't rename terminal",
        description: errorMessage(cause),
      });
    }
  },
  fail(id: WorkbenchTabId, message: string): void {
    const tab = getTerminal(id);

    if (tab === undefined) return;

    if (tab.kind === "job") {
      update(id, (current) =>
        current.kind === "shell" ? current : { ...current, rendering: { kind: "failed", message } },
      );

      return;
    }

    updateShell(id, { kind: "failed", message });
    const feed = feeds.get(id);

    if (feed !== undefined) updateProgram(id, feed.reader.close());
    stopFollowing(feed);
  },
  retryRender(id: WorkbenchTabId): void {
    const tab = getTerminal(id);
    const feed = feeds.get(id);

    if (tab?.kind !== "job" || tab.rendering.kind !== "failed" || feed === undefined) return;
    disposeOutput(id);
    update(id, (current) =>
      current.kind === "shell" ? current : { ...current, rendering: { kind: "ready" } },
    );
    followJob(tab, feed.host);
  },
  retryStream(id: WorkbenchTabId): void {
    const tab = getTerminal(id);
    const feed = feeds.get(id);

    if (tab?.kind !== "job" || tab.stream.kind !== "failed" || feed === undefined) return;
    updateStream(id, { kind: "connecting" });
    followJob(tab, feed.host);
  },
  async restart({
    id,
    host,
    folder,
  }: {
    readonly id: WorkbenchTabId;
    readonly host: TerminalHost;
    readonly folder: string;
  }): Promise<void> {
    const tab = shellTab(id);

    if (tab === undefined || tab.state.kind === "starting" || tab.state.kind === "running") return;
    const feed = feeds.get(id);

    if (tab.state.kind === "exited" && feed !== undefined && !feed.closed) {
      updateShell(id, { kind: "starting" });

      try {
        await host.connection.call("terminals.rerun", { id: tab.terminal });
      } catch (cause: unknown) {
        if (!(cause instanceof ServerError && cause.code === "conflict")) {
          updateShell(id, { kind: "exited", exitCode: tab.state.exitCode });
          throw cause;
        }
      }

      if (shellTab(id)?.state.kind !== "starting") return;
      feed.exited = false;
      feed.position = undefined;
      feed.wait = RETRY_FIRST_MS;
      updateShell(id, { kind: "running" });
      await connect(id, feed);

      return;
    }

    stopFollowing(feed);
    feeds.delete(id);

    return startShell(id, host, tab.terminal, folder, feed?.fitted);
  },
  async close(id: WorkbenchTabId): Promise<void> {
    if (getTerminal(id)?.kind === "shell") {
      await creating.get(id);
      const feed = feeds.get(id);

      if (feed !== undefined) {
        const { connection } = feed.host;
        await connection.call("terminals.stop", { id: feed.terminal }).catch(ignoreMissing);
        await connection.call("terminals.remove", { id: feed.terminal }).catch(ignoreMissing);
      }
    }

    remove(id);
  },
};

export function resetTerminalStore(): void {
  for (const id of snapshot.tabs.keys()) remove(id);
}
