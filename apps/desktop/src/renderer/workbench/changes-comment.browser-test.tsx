import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { parsePatchFiles } from "@nyte-ai/ui/diffs";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { receiveChatExcerpts } from "../shared/add-to-chat.ts";
import { patchDigest } from "../shared/patch-digest.ts";
import type { MessageReference } from "../shared/message-references.ts";
import { ChangesStack } from "./changes-stack.tsx";
import type { ChangesStackItem } from "./changes-stack-code-view.ts";

const PATH = "src/edit.ts";

const patchAt = (start: number): string => `diff --git a/${PATH} b/${PATH}
--- a/${PATH}
+++ b/${PATH}
@@ -10,4 +${String(start)},5 @@
 const ten = 10;
-const eleven = 11;
+const eleven = 110;
+const added = true;
 const twelve = 12;
 const thirteen = 13;
`;

function changed(start: number): ChangesStackItem {
  const patch = patchAt(start);

  return {
    kind: "diff",
    path: PATH,
    patch,
    digest: patchDigest(patch),
    files: parsePatchFiles(patch).flatMap((parsed) => parsed.files),
    stat: { kind: "text", added: 2, removed: 1 },
  };
}

async function until<Value>(read: () => Value | undefined | null, what: string): Promise<Value> {
  for (let frame = 0; frame < 240; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null) return value;
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
  }

  throw new Error(`Timed out waiting for ${what}: ${document.body.innerText.slice(0, 400)}`);
}

function inShadow(selector: string, scope: ParentNode = document): HTMLElement | null {
  const found = scope.querySelector<HTMLElement>(selector);

  if (found !== null) return found;
  for (const element of scope.querySelectorAll("*")) {
    const inner = element.shadowRoot === null ? null : inShadow(selector, element.shadowRoot);

    if (inner !== null) return inner;
  }

  return null;
}

function point(target: HTMLElement, type: string, buttons: number): void {
  const box = target.getBoundingClientRect();

  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      composed: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "mouse",
      button: type === "pointermove" ? -1 : 0,
      buttons,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
}

const boxText = (): string | undefined =>
  document.querySelector('textarea[aria-label="Comment"]')?.parentElement?.querySelector("div")
    ?.textContent;

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  const added: MessageReference[] = [];
  const staged: string[] = [];
  const stopReceiving = receiveChatExcerpts((excerpt) => {
    if ("reference" in excerpt && excerpt.reference !== undefined) added.push(excerpt.reference);

    return document.body;
  });
  const host = document.createElement("div");
  host.style.cssText = "width:100vw;height:100vh;display:flex;";
  document.body.append(host);
  const root = createRoot(host);
  const show = (start: number): void =>
    root.render(
      <TooltipProvider>
        <ChangesStack
          visible
          root="/tmp/nyte-comment-test/"
          items={[changed(start)]}
          collapsedPaths={[]}
          onToggleCollapsed={() => undefined}
          onExpand={() => undefined}
          scrollTop={0}
          focusPath={undefined}
          focusRevision={0}
          layout="unified"
          wordWrap={false}
          viewedState={() => "unviewed"}
          onViewedChange={() => undefined}
          onScrollTop={() => undefined}
          onActivePath={() => undefined}
          commentKey="uncommitted"
          staging={{
            state: () => "partly",
            onChange: (path, next) => staged.push(`${path} ${String(next)}`),
          }}
        />
      </TooltipProvider>,
    );

  try {
    show(10);
    const gutter = (line: number): HTMLElement | null =>
      inShadow(`[data-column-number="${String(line)}"][data-line-type="change-addition"]`);
    const first = await until(() => gutter(11), "the first added line");
    point(first, "pointermove", 0);
    const plus = await until(() => inShadow("[data-utility-button]"), "the comment button");
    point(plus, "pointerdown", 1);
    const last = await until(() => gutter(12), "the second added line");
    point(last, "pointermove", 1);
    point(last, "pointerup", 0);

    const field = await until(
      () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]'),
      "the comment box",
    );
    const opened = boxText();
    const focused = document.activeElement === field;
    document.execCommand("insertText", false, "say why");

    root.render(null);
    await until(
      () => (document.querySelector('textarea[aria-label="Comment"]') === null ? true : undefined),
      "the list of changes to go away",
    );
    show(10);
    const back = await until(
      () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]'),
      "the comment box once the list is back",
    );
    const survived = back.value;

    const box = document.querySelector<HTMLElement>(`[aria-label="Stage ${PATH}"]`);
    const stagedState = box?.getAttribute("aria-checked");
    box?.click();

    show(40);
    await until(() => gutter(41), "the refreshed diff");
    const kept = await until(
      () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]'),
      "the comment box after the refresh",
    );
    const moved = await until(
      () => (boxText() === opened ? undefined : boxText()),
      "the comment to follow its lines",
    );
    const words = kept.value;
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Add to Chat")
      ?.click();
    await until(() => added[0], "the comment in the chat");
    await until(
      () => (document.querySelector('textarea[aria-label="Comment"]') === null ? true : undefined),
      "the comment box to close",
    );

    const named = await until(
      () => document.querySelector<HTMLButtonElement>(`button[aria-label="Comment on ${PATH}"]`),
      "the header's comment button",
    );
    named.focus();
    named.click();
    await until(
      () => document.querySelector('textarea[aria-label="Comment"]'),
      "the comment box from the header",
    );
    const fromHeader = boxText();

    return JSON.stringify({
      opened,
      focused,
      survived,
      stagedState,
      staged,
      moved,
      words,
      added,
      fromHeader,
    });
  } finally {
    stopReceiving();
    root.unmount();
    host.remove();
  }
}
