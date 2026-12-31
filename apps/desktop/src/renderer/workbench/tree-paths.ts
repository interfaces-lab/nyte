import type { FileTree } from "@nyte-ai/ui/trees";

export class TreePaths {
  private paths: readonly string[] = [];

  private readonly counts = new Map<string, number>();

  has(path: string): boolean {
    return this.counts.has(path);
  }

  folders(): string[] {
    return [...this.counts.keys()]
      .filter((path) => path.endsWith("/"))
      .sort((left, right) => right.length - left.length);
  }

  sync(model: FileTree, paths: readonly string[]): void {
    const previous = this.paths;

    this.paths = paths;

    if (previous.length === 0) {
      this.counts.clear();
      for (const path of paths) this.count(path, 1);
      model.resetPaths(paths);

      return;
    }

    let start = 0;

    while (start < paths.length && previous[start] === paths[start]) start += 1;
    let end = 0;

    while (
      end < paths.length - start &&
      end < previous.length - start &&
      previous[previous.length - 1 - end] === paths[paths.length - 1 - end]
    ) {
      end += 1;
    }

    const removed = new Set(previous.slice(start, previous.length - end));
    const added = paths.slice(start, paths.length - end).filter((path) => !removed.delete(path));
    const emptied = [...removed].flatMap((path) => this.count(path, -1));

    for (const path of added) this.count(path, 1);

    if (added.length > previous.length) {
      const open = this.folders().filter((path) => {
        const item = model.getItem(path);

        return item !== null && "isExpanded" in item && item.isExpanded();
      });

      model.resetPaths(paths, { initialExpandedPaths: open });

      return;
    }

    const operations = [
      ...emptied
        .filter((path) => !this.counts.has(path) && model.getItem(path) !== null)
        .sort((left, right) => right.length - left.length)
        .map((path) => ({ type: "remove" as const, path })),
      ...added
        .filter((path) => model.getItem(path) === null)
        .map((path) => ({ type: "add" as const, path })),
    ];

    if (operations.length > 0) model.batch(operations);
  }

  private count(path: string, delta: number): string[] {
    const emptied: string[] = [];

    for (let key = path; ;) {
      const count = (this.counts.get(key) ?? 0) + delta;

      if (count === 0) {
        this.counts.delete(key);
        emptied.push(key);
      } else {
        this.counts.set(key, count);
      }

      const slash = path.lastIndexOf("/", key.length - 2);

      if (slash <= 0) return emptied;
      key = path.slice(0, slash + 1);
    }
  }
}

export function fileRow(event: Event): HTMLElement | undefined {
  const row = event
    .composedPath()
    .find(
      (target): target is HTMLElement =>
        target instanceof HTMLElement && target.dataset.type === "item",
    );

  return row?.dataset.itemType === "file" ? row : undefined;
}

/** A tree path without the slash a folder's ends in. */
export function barePath(path: string): string {
  return path.replace(/\/+$/u, "");
}
