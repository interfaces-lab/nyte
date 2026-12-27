import type { DocumentTab } from "./split-layout.ts";

export interface CodeWindowPlace {
  readonly folder: string;
  readonly tab: DocumentTab | undefined;
}

export function codeWindowUrl(href: string, place: CodeWindowPlace): string {
  const url = new URL(href);

  url.searchParams.set("folder", place.folder);

  if (place.tab === undefined) {
    url.searchParams.delete("tab");
  } else {
    const shown = place.tab;
    const tab: DocumentTab =
      shown.kind === "file"
        ? { kind: "file", path: shown.path, from: shown.from }
        : { kind: "diff", path: shown.path, style: shown.style, scope: shown.scope };

    url.searchParams.set("tab", JSON.stringify(tab));
  }

  return url.toString();
}

export function keepCodeWindowPlace(
  place: CodeWindowPlace,
  where: Pick<Location, "href">,
  history: Pick<History, "replaceState" | "state">,
): void {
  const next = codeWindowUrl(where.href, place);

  if (next !== where.href) history.replaceState(history.state, "", next);
}
