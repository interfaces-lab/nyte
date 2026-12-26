/** The path of a copy beside `path`: "a.ts" is copied to "a copy.ts", then "a copy 2.ts". */
export function copyPath(
  path: string,
  kind: "file" | "folder",
  taken: (path: string) => boolean,
): string {
  const dot = kind === "file" ? path.lastIndexOf(".") : -1;
  const named = dot > path.lastIndexOf("/") + 1;
  const stem = named ? path.slice(0, dot) : path;
  const extension = named ? path.slice(dot) : "";

  return (
    [" copy", ...Array.from({ length: 50 }, (_, index) => ` copy ${String(index + 2)}`)]
      .map((suffix) => `${stem}${suffix}${extension}`)
      .find((candidate) => !taken(candidate)) ??
    `${stem} copy ${crypto.randomUUID().slice(0, 8)}${extension}`
  );
}
