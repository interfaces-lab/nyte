// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TextRoll } from "./text-roll.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let reduced = false;

const mounted: Root[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  reduced = false;
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
});

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function show(texts: readonly string[], gap: number): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  mounted.push(root);
  for (const text of texts) {
    await act(async () => root.render(<TextRoll text={text} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(gap);
    });
  }

  return host;
}

test("each text is held for 1.2 seconds, then the next rolls in over the one leaving", async () => {
  const host = await show(["Reading a.ts", "Thinking"], 500);

  expect(host.textContent).toBe("Reading a.ts");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });

  expect(host.querySelector('[aria-hidden="true"]')?.textContent).toBe("Reading a.ts");
  expect(host.textContent).toBe("Reading a.tsThinking");
});

test("under reduced motion the next text replaces the last without a roll", async () => {
  reduced = true;
  const host = await show(["Reading a.ts", "Thinking"], 1200);

  expect(host.textContent).toBe("Thinking");
});
