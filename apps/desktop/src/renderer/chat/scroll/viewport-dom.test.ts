// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { syncSticky } from "./viewport-dom.ts";

function box(top: number, height: number): DOMRect {
  return new DOMRect(0, top, 600, height);
}

function view(scrollTop: number, prompts: readonly DOMRect[]): HTMLElement {
  const viewport = document.createElement("div");
  viewport.getBoundingClientRect = () => box(100, 400);
  Object.defineProperty(viewport, "clientHeight", { value: 400 });
  Object.defineProperty(viewport, "scrollTop", { value: scrollTop });

  for (const rect of prompts) {
    const prompt = document.createElement("div");
    prompt.dataset.stickyPrompt = "";
    prompt.getBoundingClientRect = () => rect;
    viewport.append(prompt);
  }

  return viewport;
}

function states(viewport: HTMLElement): readonly (string | undefined)[] {
  return [...viewport.children].map((prompt) =>
    prompt instanceof HTMLElement ? prompt.dataset.stickyDisabled : undefined,
  );
}

test("a prompt as tall as the view or taller doesn't stick, and a shorter one does", () => {
  const viewport = view(900, [box(100, 399), box(100, 400), box(-200, 900)]);
  syncSticky(viewport);

  expect(states(viewport)).toEqual(["false", "true", "true"]);
});

test("the top fades only while the view is scrolled and no prompt is held at its top", () => {
  const reading = view(900, [box(-400, 60), box(260, 60)]);
  syncSticky(reading);
  expect(reading.dataset.topFade).toBe("true");

  const stuck = view(900, [box(-400, 60), box(100, 60)]);
  syncSticky(stuck);
  expect(stuck.dataset.topFade).toBe("false");

  const pushed = view(900, [box(70, 60)]);
  syncSticky(pushed);
  expect(pushed.dataset.topFade).toBe("false");

  const tall = view(900, [box(100, 500)]);
  syncSticky(tall);
  expect(tall.dataset.topFade).toBe("true");

  const atStart = view(0, [box(180, 60)]);
  syncSticky(atStart);
  expect(atStart.dataset.topFade).toBe("false");
});
