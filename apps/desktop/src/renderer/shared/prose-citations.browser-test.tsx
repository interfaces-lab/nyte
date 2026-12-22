import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { mentionFile } from "../lib/use-folder-files.ts";
import "../theme/tokens.stylex.ts";
import { Prose } from "./prose.tsx";

const FILES = [
  mentionFile("/work", { path: "src/app.ts", kind: "file" }),
  mentionFile("/work", { path: "src", kind: "directory" }),
];

const MESSAGE =
  "The bug is in `src/app.ts`, next to the `src/` folder, and the paragraph keeps streaming " +
  "for a while after both paths close, so every later update patches it.\n\nDone.";

const STEP = 6;

const PATHS_CLOSED_AT = MESSAGE.indexOf(" folder,") + 1;

const painted = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });

const LATE =
  "Look at `src/app.ts` first.\n\n```ts\nexport const answer = 42;\n```\n\nThen `src/` as a whole.";

interface Report {
  readonly cited: readonly string[];
  readonly icons: number;
  readonly lostCitation: number;
  readonly lostIcon: number;
  readonly refaded: readonly string[];
  readonly recited: readonly string[];
  readonly beforeFiles: readonly string[];
  readonly afterFiles: readonly string[];
  readonly codeBlocksRemoved: number;
  readonly streamingWraps: readonly string[];
  readonly settledWraps: readonly string[];
}

export async function run(): Promise<string> {
  applyDisplayMode("light");
  const host = document.createElement("div");
  host.style.width = "640px";
  document.body.append(host);
  const root = createRoot(host);

  const draw = (markdown: string, streaming: boolean, files = FILES): void =>
    flushSync(() =>
      root.render(
        <TooltipProvider>
          <FileTypeIconSprite />
          <Prose
            markdown={markdown}
            streaming={streaming}
            files={files}
            onOpenFile={() => undefined}
          />
        </TooltipProvider>,
      ),
    );

  const tracked = new WeakSet<Node>();
  const seenFades = new WeakSet<Animation>();
  let lostCitation = 0;
  let lostIcon = 0;
  const refaded: string[] = [];

  const citedAncestor = (node: Node | null): Element | null =>
    node instanceof Element
      ? node.closest("[data-citation]")
      : (node?.parentElement?.closest("[data-citation]") ?? null);

  let watching = false;

  const observer = new MutationObserver((records) => {
    if (!watching) return;

    for (const record of records) {
      if (!tracked.has(record.target)) continue;

      if (record.type === "attributes" && record.oldValue !== null) lostCitation += 1;

      if (record.type === "childList") {
        for (const removed of record.removedNodes) {
          if (removed instanceof Element && removed.querySelector("svg") !== null) lostIcon += 1;
        }
      }
    }
  });

  observer.observe(host, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ["class", "data-citation", "data-tip"],
  });

  const track = (): void => {
    for (const element of host.querySelectorAll("[data-citation]")) {
      if (element.querySelector("svg") !== null) tracked.add(element);
    }

    for (const animation of host.getAnimations({ subtree: true })) {
      if (seenFades.has(animation)) continue;
      seenFades.add(animation);

      if (!watching) continue;
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      const citation = citedAncestor(target);

      if (citation !== null && tracked.has(citation)) refaded.push(target?.textContent ?? "");
    }
  };

  const wraps = (): readonly string[] =>
    [...host.querySelectorAll("p")].map((paragraph) =>
      getComputedStyle(paragraph).getPropertyValue("text-wrap-style"),
    );

  let streamingWraps: readonly string[] = [];

  try {
    for (let at = STEP; at < MESSAGE.length + STEP; at += STEP) {
      const streaming = at < MESSAGE.length;
      watching = at - STEP > PATHS_CLOSED_AT;
      draw(streaming ? MESSAGE.slice(0, at) : MESSAGE, streaming);

      if (streaming) streamingWraps = wraps();
      track();
      await painted();
      track();
    }

    observer.disconnect();

    const citedNow = (): string[] =>
      [...host.querySelectorAll<HTMLElement>("[data-citation]")].map(
        (element) => `${element.dataset["citation"]}:${element.textContent}`,
      );

    const cited = citedNow();
    const settledWraps = wraps();
    const icons = [...host.querySelectorAll("[data-citation]")].filter(
      (element) => element.querySelector("svg") !== null,
    ).length;

    draw(MESSAGE, false, FILES.slice(0, 1));
    await painted();
    const recited = citedNow();

    root.render(<></>);
    await painted();
    draw(LATE, false, []);
    await painted();
    const beforeFiles = citedNow();
    let codeBlocksRemoved = 0;
    const blocks = new MutationObserver((records) => {
      for (const record of records) {
        for (const removed of record.removedNodes) {
          if (
            removed instanceof Element &&
            (removed.matches("figure") || removed.querySelector("figure") !== null)
          ) {
            codeBlocksRemoved += 1;
          }
        }
      }
    });
    blocks.observe(host, { subtree: true, childList: true });
    draw(LATE, false, FILES);
    await painted();
    blocks.disconnect();

    const report: Report = {
      cited,
      icons,
      lostCitation,
      lostIcon,
      refaded,
      recited,
      beforeFiles,
      afterFiles: citedNow(),
      codeBlocksRemoved,
      streamingWraps,
      settledWraps,
    };

    return JSON.stringify(report);
  } finally {
    observer.disconnect();
    root.unmount();
    host.remove();
  }
}
