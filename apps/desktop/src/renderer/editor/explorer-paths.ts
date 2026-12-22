import type { FileTree } from "@nyte-ai/ui/trees";
import { useLayoutEffect, useRef, useState } from "react";
import { fuzzyScore } from "@nyte-ai/sdk/view";
import type { WorktreeFile } from "@nyte-ai/sdk/view";
import { TreePaths } from "../workbench/tree-paths.ts";

export type Scope = "all" | "changed";

export function useShownPaths({
  model,
  paths,
  scope,
  filter,
  revealPath,
  revealRevision,
  activePath,
}: {
  readonly model: FileTree;
  /** What {@linkcode treePaths} shows of the folder, or undefined until it is listed. */
  readonly paths: readonly string[] | undefined;
  readonly scope: Scope;
  readonly filter: string;
  readonly revealPath: string | undefined;
  readonly revealRevision: number;
  readonly activePath: string | undefined;
}) {
  const [shown] = useState(() => new TreePaths());
  const expandedFilter = useRef({ scope, filter });

  const collapseFolders = (): void => {
    for (const path of shown.folders()) {
      const item = model.getItem(path);

      if (item !== null && "collapse" in item) item.collapse();
    }
  };

  // oxlint-disable-next-line nyte-code/no-direct-effect -- pushes path changes into the imperative Pierre tree
  useLayoutEffect(() => {
    shown.sync(model, paths ?? []);

    if (paths === undefined) return;

    if (expandedFilter.current.scope === scope && expandedFilter.current.filter === filter) return;
    expandedFilter.current = { scope, filter };

    if (scope !== "changed" && filter === "") return;

    for (const path of shown.folders()) {
      const item = model.getItem(path);

      if (item !== null && "expand" in item) item.expand();
    }
  }, [model, shown, paths, scope, filter]);

  const revealed = useRef(0);
  // oxlint-disable-next-line nyte-code/no-direct-effect -- reveals the requested path once the Pierre tree has it
  useLayoutEffect(() => {
    if (revealPath === undefined || revealed.current === revealRevision) return;

    if (!shown.has(revealPath)) return;
    revealed.current = revealRevision;
    revealTreePath(model, revealPath);
  }, [model, shown, paths, revealPath, revealRevision]);

  const pendingRename = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line nyte-code/no-direct-effect -- names a completed copy only after the refreshed index has added its row
  useLayoutEffect(() => {
    const path = pendingRename.current;

    if (path === undefined || !shown.has(path)) return;
    revealTreePath(model, path);

    if (model.startRenaming(path)) pendingRename.current = undefined;
  }, [model, shown, paths]);

  const followed = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line nyte-code/no-direct-effect -- follows file activation without moving keyboard focus out of the editor
  useLayoutEffect(() => {
    if (paths === undefined || followed.current === activePath) return;
    if (activePath !== undefined && !shown.has(activePath)) return;
    followed.current = activePath;

    if (activePath === undefined) return;
    expandAncestors(model, activePath);
    model.scrollToPath(activePath, { offset: "nearest", focus: false });
  }, [model, shown, paths, activePath]);

  return {
    collapseFolders,
    renameWhenShown: (path: string) => {
      pendingRename.current = path;
    },
  };
}

export function treePaths(
  paths: readonly string[],
  changes: readonly WorktreeFile[],
  scope: Scope,
  filter: string,
): readonly string[] {
  const needle = filter.trim();

  if (scope === "all" && needle === "") return paths;
  const changed = new Set(changes.map((change) => change.path));

  return paths.filter(
    (path) =>
      (scope === "all" || changed.has(path)) &&
      (needle === "" ||
        (!path.endsWith("/") &&
          fuzzyScore(path.slice(path.lastIndexOf("/") + 1), needle) !== undefined)),
  );
}

function revealTreePath(model: FileTree, path: string): void {
  expandAncestors(model, path);

  for (const selected of model.getSelectedPaths()) model.getItem(selected)?.deselect();

  model.getItem(path)?.select();
  model.scrollToPath(path, { offset: "nearest", focus: true });
}

function expandAncestors(model: FileTree, path: string): void {
  for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1)) {
    const item = model.getItem(path.slice(0, slash + 1));

    if (item !== null && "expand" in item) item.expand();
  }
}
