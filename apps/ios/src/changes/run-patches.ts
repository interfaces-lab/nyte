import { PatchEntrySchema } from "@nyte-ai/schema";
import type { PatchEntry, RunId, WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { encodeSaved, decodeSaved, parsedRows, savedRecord } from "../store/saved.ts";
import type { KeyValue } from "../store/saved.ts";
import { lastPatches } from "./diff-lines.ts";
import type { ChangingRun } from "./turn-changes.ts";

/** The most one run's saved patches may take, in UTF-8 bytes. A larger run is fetched each time. */
export const RUN_PATCH_BYTES = 512 * 1024;

/** The most a host's saved run patches may take together, in UTF-8 bytes. */
export const HOST_PATCH_BYTES = 4 * 1024 * 1024;

interface SavedRun {
  readonly run: string;
  readonly bytes: number;
  readonly savedAt: number;
}

const encoder = new TextEncoder();

const runIndex = savedRecord<readonly SavedRun[]>("run-patches", (value) =>
  Array.isArray(value) ? value.filter(savedRun) : undefined,
);

function readRunPatches(storage: KeyValue, run: RunId): readonly PatchEntry[] | undefined {
  return decodeSaved(storage.getString(runKey(run)), (value) => parsedRows(PatchEntrySchema, value))
    ?.value;
}

/**
 * The patches each run made, oldest run first: saved ones from the host store, the rest from the
 * host in parallel. A finished run's patches are saved for next time. While the host is out of
 * reach, `refusal` says why a run that isn't saved can't load.
 */
export async function loadRunPatches({
  client,
  storage,
  workspace,
  runs,
  refusal,
}: {
  client: HostClient;
  storage: KeyValue;
  workspace: WorkspaceId;
  runs: readonly ChangingRun[];
  refusal: string | undefined;
}): Promise<(readonly PatchEntry[])[]> {
  const saved = runs.map((entry) => readRunPatches(storage, entry.run));
  const missing = runs.filter((_, index) => saved[index] === undefined);

  if (missing.length === 0) return saved.filter((entries) => entries !== undefined);

  if (refusal !== undefined) throw new Error(refusal);

  const fetched = await fetchRunPatches(
    client,
    workspace,
    missing.map((entry) => entry.run),
  );

  const savedAt = Date.now();

  for (const [index, entry] of missing.entries()) {
    const entries = fetched[index];

    if (entry.ended && entries !== undefined) saveRunPatches(storage, entry.run, entries, savedAt);
  }

  return runs.map((entry, index) => saved[index] ?? fetched[missing.indexOf(entry)] ?? []);
}

function fetchRunPatches(
  client: HostClient,
  workspaceId: WorkspaceId,
  runs: readonly RunId[],
): Promise<PatchEntry[][]> {
  const workspace = client.workspace(workspaceId);

  return Promise.all(
    runs.map(async (run) => {
      const changed = await workspace.changes({ kind: "run", run });
      const paths = changed.files.map((file) => file.path);

      return lastPatches(workspace.patches({ kind: "run", run }, paths));
    }),
  );
}

function saveRunPatches(
  storage: KeyValue,
  run: RunId,
  entries: readonly PatchEntry[],
  savedAt: number,
): void {
  const text = encodeSaved({ savedAt, value: entries });
  const bytes = encoder.encode(text).byteLength;

  if (bytes > RUN_PATCH_BYTES) return;

  storage.set(runKey(run), text);

  const saved = [
    { run, bytes, savedAt },
    ...(runIndex.read(storage)?.value ?? []).filter((entry) => entry.run !== run),
  ];

  const kept = saved.filter(
    (_, index) =>
      saved.slice(0, index + 1).reduce((total, entry) => total + entry.bytes, 0) <=
      HOST_PATCH_BYTES,
  );

  for (const entry of saved) {
    if (!kept.includes(entry)) storage.remove(runKey(entry.run));
  }

  runIndex.write(storage, { savedAt, value: kept });
}

function runKey(run: string): string {
  return JSON.stringify(["run-patches", run]);
}

function savedRun(value: unknown): value is SavedRun {
  return (
    typeof value === "object" &&
    value !== null &&
    "run" in value &&
    typeof value.run === "string" &&
    "bytes" in value &&
    typeof value.bytes === "number" &&
    "savedAt" in value &&
    typeof value.savedAt === "number"
  );
}
