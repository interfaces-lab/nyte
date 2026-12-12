import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceChanged } from "@nyte-ai/sdk/server";
import type { GitComparison } from "@nyte-ai/sdk/view";
import { decodeSaved, encodeSaved, savedRecord } from "../store/saved.ts";
import type { KeyValue } from "../store/saved.ts";
import { changedPaths } from "./diff-lines.ts";

/** The most one run's saved patches may take, in UTF-8 bytes. A larger run is fetched each time. */
export const RUN_PATCH_BYTES = 512 * 1024;

/** The most a host's saved run patches may take together, in UTF-8 bytes. */
export const HOST_PATCH_BYTES = 4 * 1024 * 1024;

interface SavedRun {
  readonly key: string;
  readonly bytes: number;
  readonly savedAt: number;
}

const encoder = new TextEncoder();

const runIndex = savedRecord<readonly SavedRun[]>("comparison-patches", (value) =>
  Array.isArray(value) ? value.flatMap((entry) => savedRun(entry) ?? []) : undefined,
);

/**
 * The patches between each pair of run snapshots, in order: saved ones from the host store, the
 * rest from the host in parallel, then saved for next time. Snapshots never change, so a saved
 * comparison stays right. While the host is out of reach, `refusal` says why one that isn't saved
 * can't load.
 */
export async function loadRunPatches({
  connection,
  storage,
  folder,
  comparisons,
  refusal,
}: {
  connection: Connection;
  storage: KeyValue;
  folder: string;
  comparisons: readonly GitComparison[];
  refusal: string | undefined;
}): Promise<(readonly WorkspaceChanged[])[]> {
  const saved = comparisons.map((comparison) => readPatches(storage, comparison));

  if (saved.every((entries) => entries !== undefined)) return saved;

  if (refusal !== undefined) throw new Error(refusal);

  return Promise.all(
    comparisons.map(async (comparison, index) => {
      const kept = saved[index];

      if (kept !== undefined) return kept;
      const entries = await comparisonPatches(connection, folder, comparison);

      savePatches(storage, comparison, entries, Date.now());

      return entries;
    }),
  );
}

/** Every file that changed between the comparison's two states, each with its patch. */
export async function comparisonPatches(
  connection: Connection,
  folder: string,
  comparison: GitComparison,
  paths?: readonly string[],
): Promise<readonly WorkspaceChanged[]> {
  const wanted =
    paths ??
    changedPaths(
      (await connection.call("git.changes", { folder, old: comparison.old, new: comparison.new }))
        .files,
    );

  if (wanted.length === 0) return [];

  return (
    await connection.call("git.patches", {
      folder,
      old: comparison.old,
      new: comparison.new,
      paths: [...wanted],
    })
  ).patches;
}

function readPatches(
  storage: KeyValue,
  comparison: GitComparison,
): readonly WorkspaceChanged[] | undefined {
  return decodeSaved(storage.getString(comparisonKey(comparison)), (value) => {
    if (!Array.isArray(value)) return undefined;
    const entries = value.map(savedPatch);

    return entries.every((entry) => entry !== undefined) ? entries : undefined;
  })?.value;
}

function savePatches(
  storage: KeyValue,
  comparison: GitComparison,
  entries: readonly WorkspaceChanged[],
  savedAt: number,
): void {
  const key = comparisonKey(comparison);
  const text = encodeSaved({ savedAt, value: entries });
  const bytes = encoder.encode(text).byteLength;

  if (bytes > RUN_PATCH_BYTES) return;

  storage.set(key, text);

  const saved = [
    { key, bytes, savedAt },
    ...(runIndex.read(storage)?.value ?? []).filter((entry) => entry.key !== key),
  ];

  let total = 0;
  const kept = saved.filter((entry) => {
    total += entry.bytes;

    return total <= HOST_PATCH_BYTES;
  });

  for (const entry of saved) {
    if (!kept.includes(entry)) storage.remove(entry.key);
  }

  runIndex.write(storage, { savedAt, value: kept });
}

function comparisonKey(comparison: GitComparison): string {
  return JSON.stringify(["comparison-patches", comparison.old, comparison.new]);
}

function savedRun(value: unknown): SavedRun | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("key" in value) || typeof value.key !== "string") return undefined;
  if (!("bytes" in value) || typeof value.bytes !== "number") return undefined;
  if (!("savedAt" in value) || typeof value.savedAt !== "number") return undefined;

  return { key: value.key, bytes: value.bytes, savedAt: value.savedAt };
}

function savedPatch(value: unknown): WorkspaceChanged | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("path" in value) || typeof value.path !== "string") return undefined;
  if (!("status" in value) || typeof value.status !== "string") return undefined;
  if (!("id" in value) || typeof value.id !== "string") return undefined;
  if (!("added" in value) || typeof value.added !== "number") return undefined;
  if (!("removed" in value) || typeof value.removed !== "number") return undefined;
  const patch = "patch" in value && typeof value.patch === "string" ? value.patch : undefined;
  const from = "from" in value && typeof value.from === "string" ? value.from : undefined;
  const limit = "limit" in value && typeof value.limit === "number" ? value.limit : undefined;

  return {
    path: value.path,
    status: value.status,
    id: value.id,
    added: value.added,
    removed: value.removed,
    ...(patch === undefined ? {} : { patch }),
    ...(from === undefined ? {} : { from }),
    ...(limit === undefined ? {} : { limit }),
    ...("binary" in value && value.binary === true ? { binary: true } : {}),
    ...("untracked" in value && value.untracked === true ? { untracked: true } : {}),
  };
}
