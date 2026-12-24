import type { LineAnnotation } from "@nyte-ai/ui/diffs";
import type { CodeViewItem } from "@nyte-ai/ui/diffs/react";

interface AnnotatedViewer {
  getItem(id: string): CodeViewItem<undefined> | undefined;
  updateItem(item: CodeViewItem<undefined>): boolean;
}

/** The lines of a document with something under them, for all that put something there. */
export class AnnotationLines {
  private readonly path: string;

  private readonly viewer: () => AnnotatedViewer | null;

  private readonly owned = new Map<object, readonly number[]>();

  private version = 0;

  constructor(path: string, viewer: () => AnnotatedViewer | null) {
    this.path = path;
    this.viewer = viewer;
  }

  /** Puts something of `owner` under these lines and no others. */
  set(owner: object, owned: Iterable<number>): void {
    this.owned.set(owner, [...owned]);
    const lines = [...new Set([...this.owned.values()].flat())].toSorted(
      (left, right) => left - right,
    );
    const viewer = this.viewer();
    const item = viewer?.getItem(this.path);

    if (viewer === null || item?.type !== "file") return;
    const held = (item.annotations ?? []).map((annotation) => annotation.lineNumber);

    if (held.length === lines.length && held.every((line, index) => line === lines[index])) return;
    this.version = Math.max(this.version, item.version ?? 0) + 1;
    const annotations: LineAnnotation[] = lines.map((lineNumber) => ({ lineNumber }));

    viewer.updateItem({ ...item, annotations, version: this.version });
  }
}
