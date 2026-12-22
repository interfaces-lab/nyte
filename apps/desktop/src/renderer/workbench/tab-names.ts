import { useBrowserSurfaces } from "../browser/browser-surfaces.ts";
import { terminalLabel, useTerminalRuntime } from "../terminal/terminal-store.ts";
import { browserSurface, workbenchTabLabel } from "./model.ts";
import type { WorkbenchStripTab, WorkbenchTab } from "./model.ts";

/**
 * Names a workbench tab as it is now: a terminal by its title, a page by its own or its site, and
 * the rest by kind. Electron titles a page that has no title with its address, less `www.`.
 */
export function useTabNames(): (tab: WorkbenchTab | WorkbenchStripTab) => string {
  const terminals = useTerminalRuntime();
  const surfaces = useBrowserSurfaces();

  return (tab) => {
    const terminal = terminals.get(tab.id);

    if (terminal !== undefined) return terminalLabel(terminal);

    if (tab.kind === "browser") {
      const host = URL.parse(tab.url)?.host.replace(/^www\./, "");
      const title = surfaces.get(browserSurface(tab))?.state?.title;

      if (host) return !title || title.startsWith(host) ? host : title;
    }

    return workbenchTabLabel(tab);
  };
}
