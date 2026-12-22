import type { WorkbenchViewKey } from "./model.ts";

function normalized(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/u, "");
}

export function workspaceFile(
  path: string,
  views: Iterable<WorkbenchViewKey>,
): { readonly view: WorkbenchViewKey; readonly relative: string } | undefined {
  const file = normalized(path);

  const owner = [...views]
    .map((view) => ({ view, root: `${normalized(view)}/` }))
    .filter((candidate) => file.startsWith(candidate.root))
    .toSorted((left, right) => right.root.length - left.root.length)[0];

  return owner === undefined
    ? undefined
    : { view: owner.view, relative: file.slice(owner.root.length) };
}

export function absolutePath(path: string, folder: string): string {
  if (path.startsWith("/")) return path;

  const parts = normalized(folder).split("/");

  for (const part of path.replace(/^\.\//u, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }

  return parts.join("/");
}

export function fileAddress(
  path: string,
  view: WorkbenchViewKey,
): { readonly folder: string; readonly path: string } {
  const inside = workspaceFile(path, [view]);

  if (inside !== undefined) return { folder: normalized(view), path: inside.relative };
  const slash = path.lastIndexOf("/");

  return { folder: slash <= 0 ? "/" : path.slice(0, slash), path: path.slice(slash + 1) };
}
