import type { DocumentTab } from "./split-layout.ts";

/** What a Code window shows that its address keeps, so a reload comes back to it. */
export interface CodeWindowPlace {
  /** The absolute path of the folder the window has open. */
  readonly folder: string;
  /** The file or diff in front, when one is. */
  readonly tab: DocumentTab | undefined;
}

/**
 * The Code window's address showing `place`. The chat it was opened to dock belongs to the
 * folder it was opened on, so a move to another folder leaves it behind.
 */
export function codeWindowUrl(href: string, place: CodeWindowPlace): string {
  const url = new URL(href);

  if (url.searchParams.get("folder") !== place.folder) url.searchParams.delete("chat");
  url.searchParams.set("folder", place.folder);

  if (place.tab === undefined) {
    url.searchParams.delete("tab");
  } else {
    const shown = place.tab;
    const tab: DocumentTab =
      shown.kind === "file"
        ? { kind: "file", path: shown.path }
        : { kind: "diff", path: shown.path, style: shown.style };

    url.searchParams.set("tab", JSON.stringify(tab));
  }

  return url.toString();
}

/** Puts `place` in the window's address, replacing the entry a reload loads. */
export function keepCodeWindowPlace(
  place: CodeWindowPlace,
  where: Pick<Location, "href">,
  history: Pick<History, "replaceState" | "state">,
): void {
  const next = codeWindowUrl(where.href, place);

  if (next !== where.href) history.replaceState(history.state, "", next);
}
