import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { mentionFile } from "../feeds/use-folder-files.ts";
import "../theme/tokens.stylex.ts";
import { Prose } from "./prose.tsx";
import type { ProseFileTarget } from "./prose.tsx";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
  }
}

const MESSAGE =
  "See `src/app.ts:12-14` and [notes](file:///work/notes.md), then read [the docs](https://example.com/docs).";

const painted = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });

const pressEnter = (): Promise<void> =>
  new Promise((resolve) => {
    document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
    window.rendererKey(JSON.stringify({ key: "Enter", code: "Enter", keyCode: 13, text: "\r" }));
  });

export async function run(): Promise<string> {
  applyDisplayMode("light");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const files: ProseFileTarget[] = [];
  const urls: string[] = [];

  try {
    flushSync(() =>
      root.render(
        <TooltipProvider>
          <Prose
            markdown={MESSAGE}
            files={[mentionFile("/work", { path: "src/app.ts", kind: "file" })]}
            onOpenFile={(target) => files.push(target)}
            onOpenUrl={(url) => urls.push(url)}
          />
        </TooltipProvider>,
      ),
    );
    await painted();

    const cited = [...host.querySelectorAll<HTMLElement>("[data-citation]")];
    const citations = cited.map(
      (element) => `${element.tagName.toLowerCase()} ${element.getAttribute("href") ?? ""}`,
    );

    cited[0]?.focus();
    const focused = document.activeElement === cited[0];
    await pressEnter();
    cited[1]?.click();
    host.querySelector<HTMLElement>('a[href^="https:"]')?.click();
    await painted();

    return JSON.stringify({ citations, focused, files, urls, hash: window.location.hash });
  } finally {
    root.unmount();
    host.remove();
  }
}
