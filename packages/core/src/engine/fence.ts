import type {
  Failure,
  HeadName,
  RefUpdate,
  RunEnd,
  RunId,
  SessionId,
  StopOutcome,
} from "@nyte-ai/schema";
import type { Kernel } from "../contract/kernel.ts";
import { decodeRunRecord } from "../contract/records.ts";
import { commit } from "../watch/commit.ts";
import { liveParts, readRunEnd } from "../watch/reads.ts";
import { stoppedParts } from "../store/parts.ts";
import { inboxRef, liveRef, runRef } from "../store/refs.ts";
import {
  attempt,
  inboxWithout,
  load,
  put,
  readCall,
  readInbox,
  readRefExpectation,
  readSession,
  readTip,
  STALE,
} from "../store/session.ts";
import { readParkedWait } from "./waits.ts";
import type { StoreConnection } from "../contract/store.ts";

export const FENCED: Failure = { class: "aborted", message: "Stopped." };

type Fence =
  | { readonly kind: "ended" }
  | { readonly kind: "stopping"; readonly head: HeadName }
  | { readonly kind: "live"; readonly head: HeadName; readonly updates: readonly RefUpdate[] };

export async function stopRun(
  kernel: Kernel,
  session: SessionId,
  run: RunId,
): Promise<StopOutcome<RunEnd>> {
  const fenced = await attempt(
    `Stopping run ${run}`,
    async (): Promise<Exclude<Fence, { readonly kind: "live" }> | typeof STALE> => {
      const read = await fence(kernel, session, run);

      if (read.kind !== "live") return read;

      return (await commit(kernel, read.updates)).kind === "set"
        ? { kind: "stopping", head: read.head }
        : STALE;
    },
  );

  if (fenced.kind === "ended") {
    const end = await readRunEnd(kernel, session, run);

    return end === null ? { kind: "missing" } : { kind: "settled", outcome: end };
  }

  await kernel.providerRuns.revoke(session, fenced.head, "stop");
  await finishFence(kernel, session, run);
  await stopAwaitedChildRuns(kernel, session, run);
  await kernel.waits.runStopped(session, run);
  kernel.wakes.notify(session, fenced.head);

  return { kind: "requested" };
}

async function stopAwaitedChildRuns(kernel: Kernel, session: SessionId, run: RunId): Promise<void> {
  const found = await load(
    kernel.store,
    await kernel.store.refs.get(runRef(session, run)),
    decodeRunRecord,
  );

  const waited = await Promise.all(
    (found?.record.parked ?? []).map(async (call) => {
      const parked = readParkedWait(
        session,
        (await readCall(kernel.store, session, call))?.record ?? null,
      );

      if (parked === null) return [];

      return ("targets" in parked.target ? parked.target.targets : [parked.target]).flatMap(
        (target) => (target.kind === "run" ? [target] : []),
      );
    }),
  );

  for (const target of waited.flat()) {
    const child = await readSession(kernel.store, target.session);

    if (child?.record.parent === session) await stopRun(kernel, target.session, target.run);
  }
}

export async function fence(kernel: Kernel, session: SessionId, run: RunId): Promise<Fence> {
  const found = await load(
    kernel.store,
    await kernel.store.refs.get(runRef(session, run)),
    decodeRunRecord,
  );

  if (found === null) return { kind: "ended" };
  const head = found.record.view.head;

  if (found.record.stopping) return { kind: "stopping", head };

  const current = await readSession(kernel.store, session);
  const [live, inbox, tip] = await Promise.all([
    liveParts(kernel, session, run),
    readInbox(kernel.store, session, head),
    readTip(kernel.store, session, head),
  ]);

  const [stopping, stopped, rewritten] = await Promise.all([
    put(kernel.store, "run", { ...found.record, stopping: true }),
    stoppedParts(kernel.store, session, head, tip, live, FENCED),
    put(kernel.store, "inbox", inboxWithout(inbox, [])),
  ]);

  return {
    kind: "live",
    head,
    updates: [
      {
        name: runRef(session, run),
        target: stopping,
        expect: found.ref.revision,
        events: [{ head, kind: "run", run, change: "stopping" }],
      },
      { name: liveRef(session, run), target: null },
      ...(current === null
        ? []
        : [
            {
              name: current.ref.name,
              expect: current.ref.revision,
              target: await put(kernel.store, "session", {
                ...current.record,
                heads: current.record.heads.map((entry) =>
                  entry.name === head
                    ? {
                        ...entry,
                        providerFence: (entry.providerFence ?? 0) + 1,
                        historyEpoch: (entry.historyEpoch ?? 0) + 1,
                      }
                    : entry,
                ),
              }),
            },
          ]),
      ...stopped,
      { name: inboxRef(session, head), target: rewritten, expect: readRefExpectation(inbox.ref) },
    ],
  };
}

export async function bumpHistoryEpoch(
  store: StoreConnection,
  session: SessionId,
  head: HeadName,
): Promise<readonly RefUpdate[]> {
  const current = await readSession(store, session);

  if (current === null) return [];

  return [
    {
      name: current.ref.name,
      expect: current.ref.revision,
      target: await put(store, "session", {
        ...current.record,
        heads: current.record.heads.map((entry) =>
          entry.name === head
            ? {
                ...entry,
                providerFence: (entry.providerFence ?? 0) + 1,
                historyEpoch: (entry.historyEpoch ?? 0) + 1,
              }
            : entry,
        ),
      }),
    },
  ];
}

export async function stopRequested(
  store: StoreConnection,
  session: SessionId,
  run: RunId,
): Promise<boolean> {
  const found = await load(store, await store.refs.get(runRef(session, run)), decodeRunRecord);

  return found?.record.stopping === true;
}

export async function finishFence(kernel: Kernel, session: SessionId, run: RunId): Promise<void> {
  kernel.runs.abort(run);

  await attempt(`Failing what run ${run} opened while it stopped`, async () => {
    const open = await liveParts(kernel, session, run);

    if (open.length === 0) return undefined;
    const found = await load(
      kernel.store,
      await kernel.store.refs.get(runRef(session, run)),
      decodeRunRecord,
    );

    if (found === null) return undefined;
    const head = found.record.view.head;
    const tip = await readTip(kernel.store, session, head);
    const updates = await stoppedParts(kernel.store, session, head, tip, open, FENCED);

    if (updates.length === 0) return undefined;

    return (await commit(kernel, updates)).kind === "set" ? undefined : STALE;
  });
}
