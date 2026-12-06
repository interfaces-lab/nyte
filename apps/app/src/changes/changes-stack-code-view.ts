import type { FileDiffMetadata } from "@nyte-ai/ui/diffs";
import type { CodeViewItem } from "@nyte-ai/ui/diffs/react";
import type { LineStat } from "@nyte-ai/sdk";
import { patchDigest } from "../diff/changes-viewed.ts";
import type { ChangeStackSection } from "../diff/stacked-diff.ts";

export type ChangesStackItem = ChangeStackSection & { readonly stat: LineStat };

interface CachedItem {
  readonly payload: string;
  readonly item: CodeViewItem<string>;
}

function placeholderDiff(path: string): FileDiffMetadata {
  return {
    name: path,
    type: "change",
    hunks: [],
    splitLineCount: 0,
    unifiedLineCount: 0,
    isPartial: false,
    deletionLines: [],
    additionLines: [],
    deletionCharacterCount: 0,
    additionCharacterCount: 0,
  };
}

export function createChangesCodeViewItems() {
  const cachedById = new Map<string, CachedItem>();

  const cachedItem = (
    id: string,
    payload: string,
    make: (cached: CodeViewItem<string> | undefined) => CodeViewItem<string>,
  ): CodeViewItem<string> => {
    const cached = cachedById.get(id);

    if (cached?.payload === payload) return cached.item;
    const item = { ...make(cached?.item), version: (cached?.item.version ?? -1) + 1 };
    cachedById.set(id, { payload, item });

    return item;
  };

  return (sources: readonly ChangesStackItem[], collapsedPaths: readonly string[]) => {
    const collapsed = new Set(collapsedPaths);
    const nextItems: CodeViewItem<string>[] = [];
    const sourceById = new Map<string, ChangesStackItem>();

    for (const source of sources) {
      const { path } = source;
      const pathCollapsed = collapsed.has(path);
      const folded = pathCollapsed ? "c" : "e";

      if (source.kind === "diff" && source.files.length > 0) {
        source.files.forEach((fileDiff, index) => {
          const id = index === 0 ? path : `${path}\u0000${String(index)}`;
          const payload = `diff\u0000${source.digest}\u0000${folded}`;
          nextItems.push(
            cachedItem(id, payload, () => ({
              id,
              type: "diff",
              fileDiff,
              collapsed: pathCollapsed,
            })),
          );
          sourceById.set(id, source);
        });
        continue;
      }

      sourceById.set(path, source);

      if (source.kind === "pending") {
        nextItems.push(
          cachedItem(path, "pending", () => ({
            id: path,
            type: "diff",
            fileDiff: placeholderDiff(path),
            collapsed: true,
          })),
        );
        continue;
      }

      const contents = source.kind === "diff" ? source.patch : "";
      const notice = source.kind === "notice" ? source.text : undefined;

      const payload =
        source.kind === "diff"
          ? `unparsed\u0000${source.digest}\u0000${folded}`
          : `${source.kind}\u0000${contents}\u0000${notice ?? ""}\u0000${folded}`;

      nextItems.push(
        cachedItem(path, payload, (cached) => {
          const cacheKey = `${path}\u0000${patchDigest(contents)}`;

          return {
            id: path,
            type: "file",
            file:
              cached?.type === "file" && cached.file.cacheKey === cacheKey
                ? cached.file
                : { name: path, contents, lang: "text", cacheKey },
            annotations: notice === undefined ? undefined : [{ lineNumber: 0, metadata: notice }],
            collapsed: pathCollapsed,
          };
        }),
      );
    }

    for (const id of cachedById.keys()) {
      if (!sourceById.has(id)) cachedById.delete(id);
    }

    return { items: nextItems, sourceById };
  };
}
