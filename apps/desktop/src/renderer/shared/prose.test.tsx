// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { Markdown } from "@nyte-ai/ui/markdown";
import { toast } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { Prose } from "./prose.tsx";

test("a link that can't open says so", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const add = vi.spyOn(toast, "add").mockReturnValue("toast");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  Object.assign(window, {
    nyteShell: {
      ...getShellBridge(),
      openExternal: () => Promise.reject(new Error("No app opens this link.")),
    },
  });
  act(() =>
    root.render(
      <TooltipProvider>
        <Prose markdown="Read [the docs](https://example.com/docs)." />
      </TooltipProvider>,
    ),
  );
  await settle();
  act(() => host.querySelector<HTMLElement>('a[href="https://example.com/docs"]')?.click());
  await settle();
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "error",
      title: "Couldn't open example.com.",
      description: "No app opens this link.",
    }),
  );
  act(() => root.unmount());
  host.remove();
  delete window.nyteShell;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const unmounts: (() => void)[] = [];

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(first: ReactElement) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = (element: ReactElement): void =>
    act(() => root.render(<TooltipProvider>{element}</TooltipProvider>));

  draw(first);
  unmounts.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  return { host, draw };
}

function mountLinks() {
  vi.useFakeTimers();
  const { host } = mount(
    <Markdown>[one](https://one.example) and [two](https://two.example)</Markdown>,
  );
  const point = (type: "pointerover" | "pointerout", name: "one" | "two"): void =>
    act(
      () =>
        void host
          .querySelector(`a[href*="${name}"]`)
          ?.dispatchEvent(new PointerEvent(type, { bubbles: true })),
    );

  return {
    over: (name: "one" | "two") => point("pointerover", name),
    out: (name: "one" | "two") => point("pointerout", name),
    pass: (ms: number) => act(() => void vi.advanceTimersByTime(ms)),
    tip: () => document.querySelector('[data-slot="tooltip-content"]')?.textContent,
  };
}

test("a link's tooltip stays when the pointer leaves the link and comes straight back", () => {
  const links = mountLinks();

  links.over("one");
  links.pass(300);
  expect(links.tip()).toContain("one.example");
  links.out("one");
  links.pass(50);
  links.over("one");
  links.pass(500);
  expect(links.tip()).toContain("one.example");
});

test("crossing a link too fast for its tooltip doesn't hurry the next link's", () => {
  const links = mountLinks();

  links.over("one");
  links.pass(50);
  links.out("one");
  links.pass(150);
  links.over("two");
  links.pass(100);
  expect(links.tip()).toBeUndefined();
  links.pass(200);
  expect(links.tip()).toContain("two.example");
});

test("a path is cited by the text it shows, both as it draws and when the files change", () => {
  const cited = (asked: string[]) => (target: string) => {
    asked.push(target);

    return undefined;
  };
  const first: string[] = [];
  const again: string[] = [];
  const text = "`a&amp;b.ts` and [c](c&amp;amp;d.ts)";
  const { draw } = mount(<Markdown citeFile={cited(first)}>{text}</Markdown>);

  draw(<Markdown citeFile={cited(again)}>{text}</Markdown>);
  expect(first).toContain("a&amp;b.ts");
  expect(again.toSorted()).toEqual(first.toSorted());
});

test("code inside a link is not cited as a path, and code inside a table cell is", () => {
  const asked: string[] = [];
  const cite = (target: string, from: "link" | "code") => {
    asked.push(`${from} ${target}`);

    return undefined;
  };

  mount(
    <Markdown citeFile={cite}>
      {"[`linked.ts`](https://example.com)\n\n| File |\n| --- |\n| `cell.ts` |\n"}
    </Markdown>,
  );
  expect(asked).toContain("code cell.ts");
  expect(asked).not.toContain("code linked.ts");
});

test("a code block that gets its language late is highlighted", async () => {
  vi.resetModules();
  const { CodeBlock } = await import("@nyte-ai/ui/markdown");
  const code = "const answer = 42;";
  const { host, draw } = mount(<CodeBlock code={code} language="" />);

  await settle();
  expect(host.querySelector("code span")).toBeNull();
  draw(<CodeBlock code={code} language="ts" />);
  await vi.waitFor(async () => {
    await settle();
    expect(host.querySelector("code span span")).not.toBeNull();
  });
});
