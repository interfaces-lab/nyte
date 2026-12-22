export type TypedFolder =
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "invalid"; readonly message: string };

const HOME = /^\/(?:Users|home)\/[^/]+/;

export function typedFolder(typed: string, known: readonly string[]): TypedFolder {
  const text = typed.trim();

  if (text.startsWith("/")) return { kind: "path", path: withoutTrailingSlash(text) };
  if (text === "~" || text.startsWith("~/")) {
    const home = known.map((path) => HOME.exec(path)?.[0]).find((match) => match !== undefined);

    if (home === undefined) {
      return { kind: "invalid", message: "Type the folder’s full path, starting with /." };
    }

    return { kind: "path", path: withoutTrailingSlash(home + text.slice(1)) };
  }

  return {
    kind: "invalid",
    message:
      text === ""
        ? "Type the folder’s path."
        : "Type the folder’s full path, starting with / or ~/.",
  };
}

function withoutTrailingSlash(path: string): string {
  const trimmed = path.replace(/\/+$/, "");

  return trimmed === "" ? "/" : trimmed;
}
