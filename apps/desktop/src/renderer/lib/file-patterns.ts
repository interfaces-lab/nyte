/** The globs in a "Files to include" or "Files to exclude" field. */
export function filePatterns(value: string): string[] {
  const written = value.match(/(?:\{[^}]*\}|[^,;])+/gu) ?? [];

  return written.flatMap((part) => {
    const pattern = part.trim().replace(/^(?:\.?\/+)+/u, "");
    const path = pattern.replace(/\/+$/u, "");

    if (path === "" || path === ".") return [];
    if (/[*?[{]/u.test(path)) return [pattern];
    const within = `${path.includes("/") ? "" : "**/"}${path}/**`;

    return pattern.endsWith("/") ? [within] : [path, within];
  });
}
