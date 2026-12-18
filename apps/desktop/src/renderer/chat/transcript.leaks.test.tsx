// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRunView, ChatsTurn } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, test, vi } from "vitest";
import { expectCollected } from "../../../test/collectable.ts";
import { trackResources } from "../../../test/resource-balance.ts";
import type { ResourceBalance } from "../../../test/resource-balance.ts";
import { ChatTranscript } from "./transcript.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const AT = "2026-12-11T16:58:00.000Z";

function turn(index: number): ChatsTurn {
  return {
    id: `turn_${String(index)}`,
    run: `run_${String(index)}`,
    created_at: AT,
    sequence: String(index + 1),
    text: `Question ${String(index)}`,
    work: { steps: 0, calls: 0 },
    steps: [],
    answer: {
      id: `reply_${String(index)}`,
      created_at: AT,
      text: `Answer ${String(index)} with \`code\`, a [link](https://example.com) and a list:\n\n- one\n- two`,
    },
  };
}

function run(index: number): ChatsRunView {
  return { id: `run_${String(index)}`, status: "completed", created_at: AT, ended_at: AT };
}

let balance: ResourceBalance;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  balance = trackResources();
});

afterEach(() => {
  balance.restore();
  vi.useRealTimers();
});

async function frames(): Promise<void> {
  await act(async () => {
    vi.runOnlyPendingTimers();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
}

function Settles(): ReactElement {
  const [settled, setSettled] = useState(false);

  useMountEffect(() => setSettled(true));

  return <p>{String(settled)}</p>;
}

// WARNING: React keeps the last root whose passive effects scheduled an update until another root's do; have one do so before collecting.
function commitElsewhere(): void {
  const other = createRoot(document.createElement("div"));

  act(() => other.render(<Settles />));
  act(() => other.unmount());
}

async function readAndClose(count: number): Promise<Record<string, WeakRef<object>>> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const turns = Array.from({ length: count }, (_, index) => turn(index));
  const runs = turns.map((_, index) => run(index));

  for (let shown = 1; shown <= count; shown += 1) {
    act(() =>
      root.render(
        <ChatTranscript
          turns={turns.slice(0, shown)}
          runs={runs.slice(0, shown)}
          work={new Map()}
        />,
      ),
    );
    await frames();
  }
  act(() => root.unmount());
  host.remove();
  await frames();
  act(() => {
    vi.runOnlyPendingTimers();
  });
  commitElsewhere();

  return Object.fromEntries(turns.map((each) => [`${each.id}, closed`, new WeakRef(each)]));
}

test("a transcript that grows turn by turn and closes gives back every timer, frame, observer and listener, and keeps none of its turns", async () => {
  await readAndClose(2);
  balance.rebase();
  const turns = await readAndClose(6);

  balance.expectBalanced();
  balance.restore();
  vi.useRealTimers();
  await expectCollected(turns);
});
