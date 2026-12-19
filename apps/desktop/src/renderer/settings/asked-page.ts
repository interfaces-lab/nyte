import { readOpenSection } from "./sections.ts";
import type { OpenSection } from "./sections.ts";

/**
 * Reads the page the Settings window was opened on from its address, then removes it from the
 * address. A reload then stays on the page the owner moved to, which the window keeps. Returns
 * `undefined` when the address names no page or one Settings doesn't have.
 */
export function takeAskedPage(
  where: Pick<Location, "href">,
  history: Pick<History, "replaceState" | "state">,
): OpenSection | undefined {
  const url = new URL(where.href);
  const page = url.searchParams.get("page");

  if (page === null) return undefined;
  url.searchParams.delete("page");
  history.replaceState(history.state, "", url.toString());

  return readOpenSection(page);
}
