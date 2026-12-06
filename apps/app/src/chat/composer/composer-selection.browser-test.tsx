import "../../../test/window-bridge.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRef } from "react";
import type { ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { CommandInfo } from "@nyte-ai/sdk";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import "../../theme/tokens.stylex.ts";
import "../../theme/global.css";
import { ComposerFrame } from "./composer-frame.tsx";
import type { ComposerDocumentState } from "../../panes/composer-document.ts";
import type { ComposerEditorHandle } from "./composer-editor.tsx";

declare global {
  interface Window {
    readonly rendererMouseClick: (payload: string) => void;
  }
}

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function paint(): Promise<void> {
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

async function click(x: number, y: number, shift: boolean): Promise<void> {
  await new Promise<void>((resolve) => {
    document.addEventListener("renderer-mouse-clicked", () => resolve(), { once: true });
    window.rendererMouseClick(JSON.stringify({ x, y, shift }));
  });
  await paint();
}

function lastGlyph(area: HTMLElement): DOMRect {
  const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
  let last: Node | null = null;

  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) last = node;

  if (!(last instanceof Text)) throw new Error("Text unavailable");
  const range = document.createRange();
  range.setStart(last, last.length - 1);
  range.setEnd(last, last.length);

  return range.getBoundingClientRect();
}

async function until<T>(read: () => T | null | undefined, what: string): Promise<T> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const value = read();

    if (value !== null && value !== undefined) return value;
    await paint();
  }

  throw new Error(`Timed out waiting for ${what}`);
}

const WEBSEARCH_KEY = {
  name: "websearch-key",
  description: "Set the web search key",
  owner: "web",
  side: "core",
  title: "Web search key",
  takesText: true,
  completes: true,
} satisfies CommandInfo;

async function checkArgumentCompletion(root: Root, client: QueryClient): Promise<void> {
  const editorRef = createRef<ComposerEditorHandle>();
  const prefixes: string[] = [];
  let draft: ComposerDocumentState = { text: "", selectionStart: 0, selectionEnd: 0 };

  const completeCommand = async (name: string, prefix: string) => {
    prefixes.push(prefix);

    return name === "websearch-key" && !/\s/u.test(prefix) && "tavily".startsWith(prefix)
      ? [{ value: "tavily ", label: "tavily" }]
      : [];
  };

  flushSync(() =>
    root.render(
      <QueryClientProvider client={client}>
        <ComposerFrame
          surface="follow-up"
          document={draft}
          onDocumentChange={(next) => {
            draft = next;
          }}
          onSubmit={() => undefined}
          placeholder="Message"
          inputRef={(next) => {
            editorRef.current = next;
          }}
          suggestionCatalog={{ status: "ready", data: { commands: [WEBSEARCH_KEY], skills: [] } }}
          completeCommand={completeCommand}
        />
      </QueryClientProvider>,
    ),
  );
  await paint();
  const editor = editorRef.current;
  const area = editor?.readElement() ?? null;

  if (editor === null || area === null) throw new Error("Editor unavailable");
  flushSync(() => editor.focus());
  document.execCommand("insertText", false, "/websearch-key ta");

  const option = await until(
    () =>
      [...document.querySelectorAll("[role='option']")].find(
        (node) => node.textContent === "tavily",
      ),
    "the tavily suggestion",
  );

  check(option.getAttribute("aria-selected") === "true", "The first suggestion is selected");
  check(
    getComputedStyle(option).backgroundColor !== "rgba(0, 0, 0, 0)",
    "The first suggestion shows its highlight before any key or pointer move",
  );
  check(prefixes.at(-1) === "ta", `Asked with the typed prefix, got ${JSON.stringify(prefixes)}`);

  area.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  await until(
    () => (editor.readDocument().text === "/websearch-key tavily " ? true : undefined),
    `the picked argument, draft ${JSON.stringify(editor.readDocument().text)}`,
  );
  await paint();
  check(
    document.querySelector("[role='option']") === null,
    "An empty answer hides the argument menu",
  );
}

const variants = [
  { name: "expanded", surface: "follow-up" },
  { name: "floating", surface: "follow-up", floating: true },
  { name: "new-chat", surface: "new-chat" },
  { name: "message-edit", surface: "follow-up", editing: { kind: "message", onCancel: () => {} } },
  { name: "compact", surface: "follow-up" },
  { name: "narrow", surface: "follow-up" },
] satisfies readonly (Pick<
  ComponentProps<typeof ComposerFrame>,
  "surface" | "floating" | "editing"
> & { name: string })[];

export async function run(): Promise<string> {
  const host = document.createElement("div");
  host.style.cssText = "width: 600px; margin: 40px";
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  const editorRef = createRef<ComposerEditorHandle>();
  let draft: ComposerDocumentState = { text: "", selectionStart: 0, selectionEnd: 0 };
  const failures: string[] = [];

  try {
    for (const variant of variants) {
      host.style.width = variant.name === "narrow" ? "280px" : "600px";
      const text = variant.name === "compact" ? "First sentence here" : "First line\nSecond line";
      draft = { text, selectionStart: 0, selectionEnd: 0 };
      flushSync(() =>
        root.render(
          <QueryClientProvider client={client}>
            <ComposerFrame
              key={variant.name}
              {...variant}
              document={draft}
              onDocumentChange={(next) => {
                draft = next;
              }}
              onSubmit={() => undefined}
              placeholder="Message"
              inputRef={(next) => {
                editorRef.current = next;
              }}
            />
          </QueryClientProvider>,
        ),
      );
      await paint();
      const editor = editorRef.current;
      const area = editor?.readElement() ?? null;
      const frame = area?.closest("form") ?? null;

      if (editor === null || area === null || frame === null) throw new Error("Editor unavailable");
      flushSync(() => editor.focus());
      await paint();
      const bounds = area.getBoundingClientRect();
      const frameBounds = frame.getBoundingClientRect();
      const last = lastGlyph(area);

      if (variant.name === "compact") {
        check(
          area.clientHeight === Number.parseFloat(getComputedStyle(area).minHeight),
          "Single-line draft stays compact",
        );
        check(
          frameBounds.height === Number.parseFloat(getComputedStyle(frame).minHeight),
          "Compact padding preserves the pill height",
        );
      }

      const top = { x: bounds.left + 40, y: frameBounds.top + 2 };
      const bottom = { x: last.left, y: bounds.bottom - 2 };

      for (const [name, point] of Object.entries({
        top,
        bottom,
        left: { x: bounds.left + 1, y: last.top + last.height / 2 },
        right: { x: bounds.right - 1, y: last.top + last.height / 2 },
      })) {
        const owner = document.elementFromPoint(point.x, point.y);

        if (!(owner instanceof HTMLElement && owner.isContentEditable)) {
          failures.push(`${variant.name}/${name}: padding hit ${String(owner?.tagName)}`);
        }
      }

      await click(top.x, top.y, false);
      await click(bottom.x, bottom.y, true);
      const selected = editor.readDocument();

      if (selected.selectionStart !== 0 || selected.selectionEnd !== text.length) {
        failures.push(`${variant.name}: padding clicks selected ${JSON.stringify(selected)}`);
      }

      if (variant.name === "narrow") {
        const outside = document.createElement("button");
        document.body.append(outside);
        outside.focus();
        await paint();
        const clipped = frame.getBoundingClientRect().height;
        check(
          clipped === Number.parseFloat(getComputedStyle(frame).minHeight),
          "Blur clips a narrow multiline draft",
        );
        flushSync(() => editor.focus());
        await paint();
        check(frame.getBoundingClientRect().height > clipped, "Focus restores the expanded draft");
        outside.remove();
      }
    }

    await checkArgumentCompletion(root, client);
    check(failures.length === 0, failures.join("\n"));

    return "passed";
  } finally {
    flushSync(() => root.unmount());
    client.clear();
    host.remove();
  }
}

applyDisplayMode("light");
