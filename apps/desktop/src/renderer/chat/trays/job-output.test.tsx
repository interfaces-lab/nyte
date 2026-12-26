// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import { act, Activity } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JobOutput } from "./job-output.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const REJECT = 0x82;

class Lane extends EventTarget {
  static opened: Lane[] = [];
  binaryType = "blob";
  hello: Uint8Array | undefined;

  constructor() {
    super();
    Lane.opened.push(this);
  }

  send(data: Uint8Array): void {
    this.hello ??= data;
  }

  close(): void {
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1000 }));
  }

  refuse(): void {
    this.dispatchEvent(new Event("open"));
    this.dispatchEvent(
      Object.assign(new Event("message"), { data: Uint8Array.of(REJECT, 1).buffer }),
    );
    this.close();
  }

  serve(output: string): void {
    this.dispatchEvent(new Event("open"));
    const after = Number(
      new DataView(this.hello?.buffer ?? new ArrayBuffer(33)).getBigInt64(25, true),
    );
    const bytes = new TextEncoder().encode(output).subarray(Math.max(0, after));
    const data = new Uint8Array(9 + bytes.length);
    data[0] = 0x11;
    new DataView(data.buffer).setBigInt64(1, BigInt(Math.max(0, after)), true);
    data.set(bytes, 9);
    for (const frame of [Uint8Array.of(0x81), ...(bytes.length === 0 ? [] : [data])]) {
      this.dispatchEvent(Object.assign(new Event("message"), { data: frame.slice().buffer }));
    }
  }
}

// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the output reads only terminals.connect's ticket
const connection = {
  call: () => Promise.resolve({ ticket: "AAAAAAAAAAAAAAAAAAAAAA" }),
  state: { get: () => ({ kind: "opening" }) },
} as unknown as Connection;

const job: TerminalsTerminal = {
  id: "term_00000001-0000-4000-8000-000000000001",
  folder: "/repo",
  columns: 80,
  rows: 24,
  busy: false,
  epoch: 1,
  pid: 1,
  started_at: 1,
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  Lane.opened = [];
  vi.stubGlobal("WebSocket", Lane);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test("output shown again after its chat was hidden goes on from where it was, and a rerun starts over", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const show = async (mode: "visible" | "hidden", terminal = job): Promise<void> => {
    await act(async () =>
      root.render(
        <Activity mode={mode}>
          <JobOutput connection={connection} terminal={terminal} />
        </Activity>,
      ),
    );
  };
  const text = (): string | null | undefined => host.querySelector("pre")?.textContent;

  await show("visible");
  await act(async () => Lane.opened[0]?.serve("single-line\n"));
  await show("hidden");
  await show("visible");
  await act(async () => Lane.opened[1]?.serve("single-line\n"));

  expect(text()).toBe("single-line\n");

  await show("visible", { ...job, epoch: 2 });
  await act(async () => Lane.opened[2]?.serve("fresh run"));

  expect(text()).toBe("fresh run");
  act(() => root.unmount());
});

test("a stream the server refuses is an error once, and isn't asked for again", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<JobOutput connection={connection} terminal={job} />));
  await act(async () => Lane.opened[0]?.refuse());
  await act(async () => vi.advanceTimersByTimeAsync(5000));

  expect(host.textContent).toContain("the server refused the terminal stream");
  expect(Lane.opened).toHaveLength(1);
  act(() => root.unmount());
  vi.useRealTimers();
});
