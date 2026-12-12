import type { WorkbenchViewKey } from "./model.ts";

function normalized(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/u, "");
}

/** The folder a path is in, of the views given, and its path there. A view's key is its folder. */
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

/** An absolute path for a path an answer or a tool names, which may be relative to the folder. */
export function absolutePath(path: string, folder: string): string {
  if (path.startsWith("/")) return path;

  const parts = normalized(folder).split("/");

  for (const part of path.replace(/^\.\//u, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }

  return parts.join("/");
}

/**
 * The folder and the path in it that the server's `files.*` calls take for a file: its path in the
 * view's folder when it is there, else its own folder, since the server refuses a path that leads
 * out of the folder it is given.
 */
export function fileAddress(
  path: string,
  view: WorkbenchViewKey,
): { readonly folder: string; readonly path: string } {
  const inside = workspaceFile(path, [view]);

  if (inside !== undefined) return { folder: normalized(view), path: inside.relative };
  const slash = path.lastIndexOf("/");

  return { folder: slash <= 0 ? "/" : path.slice(0, slash), path: path.slice(slash + 1) };
}
