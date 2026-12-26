// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceFound, WorkspaceMatch } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { documentSaves } from "./document-saves.ts";
import { previewMatch, SearchPanel } from "./search-panel.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type PanelProps = ComponentProps<typeof SearchPanel>;

interface Search {
  readonly params: Record<string, unknown>;
  readonly found: (path: string, ...matches: readonly WorkspaceMatch[]) => Promise<void>;
  readonly end: (result?: { readonly truncated: boolean }) => Promise<void>;
  readonly fail: (message: string) => Promise<void>;
}

const unmounts: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

function match(line: number, text: string, word = "greet"): WorkspaceMatch {
  return { line, column: text.indexOf(word) + 1, length: word.length, text };
}

function mount(props: Partial<PanelProps> = {}) {
  const searches: Search[] = [];
  const onOpen = vi.fn<PanelProps["onOpen"]>();

  async function* watch(
    _method: string,
    params: Record<string, unknown>,
  ): AsyncGenerator<WorkspaceFound, unknown> {
    const steps: (() => IteratorResult<WorkspaceFound, unknown>)[] = [];
    let wake = (): void => undefined;
    const add = async (step: () => IteratorResult<WorkspaceFound, unknown>): Promise<void> => {
      steps.push(step);
      wake();
      await wait(32);
    };

    searches.push({
      params,
      found: (path, ...matches) =>
        add(() => ({ done: false, value: { path, matches: [...matches] } })),
      end: (result = { truncated: false }) => add(() => ({ done: true, value: result })),
      fail: (message) =>
        add(() => {
          throw new Error(message);
        }),
    });

    for (;;) {
      const step = steps.shift();

      if (step === undefined) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        continue;
      }
      const next = step();

      if (next.done === true) return next.value;
      yield next.value;
    }
  }

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the one stream the panel opens
  const connection = { watch } as unknown as Connection;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let current = props;
  const render = (next: Partial<PanelProps>): void => {
    current = { ...current, ...next };
    act(() =>
      root.render(
        <SearchPanel connection={connection} folder="/repo" onOpen={onOpen} {...current} />,
      ),
    );
  };

  render({});
  unmounts.push(() => act(() => root.unmount()));

  return { host, searches, onOpen, render };
}

async function wait(ms: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function field(label: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);

  if (found === null) throw new Error(`No field ${label}`);

  return found;
}

function type(label: string, text: string): void {
  const input = field(label);

  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(key: string): void {
  act(
    () =>
      void document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      ),
  );
}

function button(label: string): HTMLButtonElement {
  const found = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  if (found === null) throw new Error(`No button ${label}`);

  return found;
}

function results(): (string | null)[] {
  return [...document.querySelectorAll("[data-search-row]")].map((row) =>
    row.getAttribute("aria-label"),
  );
}

describe("the search panel", () => {
  test("says Searching… from the first letter and keeps the old results until new ones come", async () => {
    const { host, searches } = mount();

    type("Search files", "greet");
    expect(host.textContent).toContain("Searching…");
    expect(host.textContent).not.toContain("No results");

    await wait(200);
    await searches[0]?.found("a.ts", match(1, "greet()"));
    await searches[0]?.end();
    expect(host.textContent).toContain("1 result in 1 file");

    type("Search files", "greeting");
    await wait(200);
    expect(results()).toEqual(["a.ts, 1 result", "a.ts, line 1: greet()"]);
    await searches[1]?.found("b.ts", match(2, "greeting()"));
    expect(results()).toEqual(["b.ts, 1 result", "b.ts, line 2: greeting()"]);
    await searches[1]?.end();

    type("Search files", "gone");
    await wait(200);
    await searches[2]?.end();
    expect(host.textContent).toContain("No results for “gone”.");
    expect(host.textContent).not.toContain("0 results");
  });

  test("takes the text with its spaces and a folder as everything in it", async () => {
    const { host, searches } = mount();

    type("Search files", " foo");
    act(() => button("Search Details").click());
    type("Files to include", "./src/lib");
    act(() => button("Search Details").click());
    expect(host.textContent).toContain("Only in ./src/lib");
    await wait(200);
    expect(searches.map((search) => search.params)).toEqual([
      expect.objectContaining({ query: " foo", include: ["src/lib", "src/lib/**"], exclude: [] }),
    ]);
  });

  test("says that the limit was reached only when the server stopped at it", async () => {
    const { host, searches } = mount();
    const many = Array.from({ length: 400 }, (_, index) => match(index + 1, "greet"));

    type("Search files", "greet");
    await wait(200);
    await searches[0]?.found("a.ts", ...many);
    await searches[0]?.end();
    expect(host.textContent).toContain("400 results in 1 file");
    expect(host.textContent).not.toContain("limit");

    act(() => field("Search files").focus());
    press("Enter");
    await wait(0);
    await searches[1]?.found("a.ts", ...many);
    await searches[1]?.end({ truncated: true });
    expect(host.textContent).toContain(
      "400 results in 1 file. Search limit reached. Narrow your query or filters.",
    );
  });

  test("shows why a search failed without a count", async () => {
    const { host, searches } = mount();

    type("Search files", "(foo");
    await wait(200);
    await searches[0]?.fail("Invalid pattern");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Invalid pattern");
    expect(host.textContent).not.toMatch(/result/u);
  });

  test("searches again after a save, at once or when it shows again, and keeps what it had meanwhile", async () => {
    const { searches, render } = mount();

    type("Search files", "greet");
    await wait(200);
    await searches[0]?.found("a.ts", match(1, "greet()"));
    await searches[0]?.end();

    act(() => documentSaves.notify());
    await wait(600);
    expect(results()).toEqual(["a.ts, 1 result", "a.ts, line 1: greet()"]);
    await searches[1]?.found("a.ts", match(3, "greet()"));
    await searches[1]?.end();
    expect(results()).toEqual(["a.ts, 1 result", "a.ts, line 3: greet()"]);

    render({ shown: false });
    act(() => documentSaves.notify());
    await wait(600);
    expect(searches).toHaveLength(2);
    render({ shown: true });
    await wait(0);
    expect(searches).toHaveLength(3);
  });

  test("goes from the field through the results with the arrows, folds a file, and opens a match", async () => {
    const { searches, onOpen } = mount();
    const first = match(1, "greet()");
    const label = (): string | null | undefined =>
      document.activeElement?.getAttribute("aria-label");

    type("Search files", "greet");
    await wait(200);
    await searches[0]?.found("a.ts", first, match(4, "const greet = 1"));
    await searches[0]?.found("b.ts", match(2, "greet"));
    await searches[0]?.end();
    act(() => field("Search files").focus());
    press("ArrowDown");
    expect(label()).toBe("a.ts, 2 results");
    press("ArrowDown");
    press("ArrowDown");
    expect(label()).toBe("a.ts, line 4: const greet = 1");
    expect(document.querySelectorAll('[data-search-row][tabindex="0"]')).toHaveLength(1);

    press("ArrowLeft");
    press("ArrowLeft");
    expect(results()).toEqual(["a.ts, 2 results", "b.ts, 1 result", "b.ts, line 2: greet"]);
    press("ArrowRight");
    press("ArrowUp");
    expect(label()).toBe("Search files");

    const row = button("a.ts, line 1: greet()");
    const click = (kind: string, detail: number): void =>
      act(
        () =>
          void row.dispatchEvent(new MouseEvent(kind, { bubbles: true, altKey: true, detail })),
      );

    click("click", 1);
    click("click", 2);
    click("dblclick", 2);
    expect(onOpen.mock.calls).toEqual([["a.ts", first, { inSplit: true, preview: false }]]);
  });
});

describe("previewMatch", () => {
  test("drops the indent and splits the line around the match", () => {
    expect(
      previewMatch({
        line: 403,
        column: 19,
        length: 11,
        text: "\t\tclear(d.changes[documentLog:])",
      }),
    ).toEqual({ before: "clear(d.changes[", match: "documentLog", after: ":])" });
  });

  test("starts a match far into the line at a whole word", () => {
    expect(
      previewMatch({
        line: 1,
        column: 49,
        length: 3,
        text: "the quick brown fox jumps over the lazy dog and hit tail  ",
      }),
    ).toEqual({
      before: "…brown fox jumps over the lazy dog and ",
      match: "hit",
      after: " tail",
    });
  });
});
