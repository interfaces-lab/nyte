// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { trackResources } from "../../../test/resource-balance.ts";
import type { ResourceBalance } from "../../../test/resource-balance.ts";
import { CanvasFrame } from "./canvas-frame.tsx";
import { drawCanvasOutOfSight } from "./canvas-measure.ts";
import { loadCanvasShell } from "./canvas-shell.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const CANVAS = { runtime: 1, code: "export default () => null", title: "Bench", height: 240 };

let balance: ResourceBalance;

beforeAll(async () => {
  await loadCanvasShell();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  balance = trackResources();
});

afterEach(() => {
  balance.restore();
});

async function drawAndClose(): Promise<void> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  await act(async () => {
    root.render(<CanvasFrame state={CANVAS} />);
    await loadCanvasShell();
  });
  expect(host.querySelector("iframe")).not.toBeNull();
  await act(async () => {
    root.render(<CanvasFrame state={{ ...CANVAS, code: "export default () => 1" }} />);
    await Promise.resolve();
  });
  act(() => root.unmount());
  host.remove();
}

test("a canvas in a chat that is drawn, redrawn and closed stops listening to its frame", async () => {
  await drawAndClose();
  balance.rebase();
  await drawAndClose();
  balance.expectBalanced();
});

test("a canvas drawn out of sight for the agent and called off gives back its frame, listener and timers", async () => {
  const stop = new AbortController();
  const drawing = drawCanvasOutOfSight(
    {
      chat: "chat_1",
      run: "run_1",
      call: "call_1",
      canvas: "canvas_1",
      title: "Bench",
      code: CANVAS.code,
      runtime: 1,
    },
    stop.signal,
  );

  await Promise.resolve();
  stop.abort(new Error("called off"));
  await expect(drawing).rejects.toThrow("called off");
  expect(document.querySelectorAll("iframe")).toHaveLength(0);
  balance.expectBalanced();
});
