export function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, "");

  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1) || path;
}

/** A path as someone in `folder` would write it: relative when it is inside. */
export function relativeTo(folder: string, path: string): string {
  const root = folder.endsWith("/") ? folder : `${folder}/`;

  return path.startsWith(root) ? path.slice(root.length) : path;
}
