import { readOpenSection } from "./sections.ts";
import type { OpenSection } from "./sections.ts";

/**
 * The page the Settings window was opened on, taken off its address: a reload then stays on the
 * page the owner moved to since, which the window keeps.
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
