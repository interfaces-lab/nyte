import { Type } from "typebox";
import { Value } from "typebox/value";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceChanged } from "@nyte-ai/sdk/server";
import { revertPaths } from "@nyte-ai/sdk/view";
import type { GitComparison } from "@nyte-ai/sdk/view";
import { decodeSaved, encodeSaved, savedRecord } from "../store/saved.ts";
import type { KeyValue } from "../store/saved.ts";

const RUN_PATCH_BYTES = 512 * 1024;

const HOST_PATCH_BYTES = 4 * 1024 * 1024;

interface SavedRun {
  readonly key: string;
  readonly bytes: number;
  readonly savedAt: number;
}

const encoder = new TextEncoder();

const runIndex = savedRecord<readonly SavedRun[]>("comparison-patches", (value) =>
  Array.isArray(value)
    ? value.filter((entry): entry is SavedRun => Value.Check(SavedRunSchema, entry))
    : undefined,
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
    (
      await connection.call("git.changes", { folder, old: comparison.old, new: comparison.new })
    ).files.flatMap(revertPaths);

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
  return decodeSaved(storage.getString(comparisonKey(comparison)), (value) =>
    Value.Check(SavedPatchesSchema, value) ? value : undefined,
  )?.value;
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

const SavedRunSchema = Type.Object({
  key: Type.String(),
  bytes: Type.Number(),
  savedAt: Type.Number(),
});

const SavedPatchesSchema = Type.Array(
  Type.Object({
    path: Type.String(),
    status: Type.String(),
    id: Type.String(),
    added: Type.Number(),
    removed: Type.Number(),
    patch: Type.Optional(Type.String()),
    from: Type.Optional(Type.String()),
    limit: Type.Optional(Type.Number()),
    binary: Type.Optional(Type.Boolean()),
    untracked: Type.Optional(Type.Boolean()),
  }),
);
