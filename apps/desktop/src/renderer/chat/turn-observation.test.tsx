// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsObservation, ChatsRunView, ChatsTurn, Params } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { OpenFile } from "../shared/open-file-context.ts";
import { observationSender } from "./send-observation.ts";
import type { ObservationServer } from "./send-observation.ts";
import { ChatTranscript } from "./transcript.tsx";
import type { TranscriptScope } from "./transcript-context.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const AT = "2026-12-11T16:58:00.000Z";

const turns: readonly ChatsTurn[] = [
  {
    id: "turn_1",
    run: "run_1",
    created_at: AT,
    sequence: "1",
    text: "Rename greet to hello.",
    work: { steps: 1 },
    steps: [],
    answer: { id: "reply_1", created_at: AT, text: "Renamed." },
  },
];

const observed: ChatsObservation = {
  state: "findings",
  at: AT,
  changed: 1,
  edited: 1,
  scopes: [{ path: "server/modules/code", compared: "start" }],
  findings: [
    {
      path: "server/modules/code/check.go",
      line: 120,
      column: 14,
      message: "undefined: greet",
      checkers: ["gopls"],
      scope: "server/modules/code",
      status: "new",
    },
    {
      path: "server/modules/code/code.go",
      line: 33,
      column: 2,
      message: "too many arguments in call to greet",
      checkers: ["gopls"],
      scope: "server/modules/code",
      status: "new",
    },
  ],
  counts: { new: 2, present: 0, unchanged: 0, fixed: 0 },
  answer: {
    state: "partial",
    checked: "41 files",
    unchecked: [
      {
        what: "golangci-lint",
        why: "declared in .nyte/code.json, not run: the folder is not trusted",
      },
    ],
  },
};

function run(observation?: ChatsObservation): readonly ChatsRunView[] {
  return [{ id: "run_1", status: "completed", created_at: AT, ended_at: AT, observation }];
}

function server(supported: boolean): {
  readonly connection: ObservationServer;
  readonly sent: Params<"runs.send_observation">[];
} {
  const sent: Params<"runs.send_observation">[] = [];

  return {
    sent,
    connection: {
      supports: () => supported,
      call: (_method, params) => {
        sent.push(params);

        return Promise.resolve({});
      },
    },
  };
}

function scopeFor(connection: ObservationServer): TranscriptScope {
  return {
    chatId: "chat_1",
    readEntry: () => Promise.reject(new Error("unread")),
    sendObservation: observationSender(connection, "chat_1"),
  };
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
});

function mount(element: ReactElement): {
  readonly host: HTMLElement;
  readonly show: (next: ReactElement) => void;
} {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (next: ReactElement): void => act(() => root.render(next));
  show(element);
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  return { host, show };
}

function row(host: HTMLElement): HTMLElement | null {
  return host.querySelector<HTMLElement>('[data-row-key="observation:turn_1"]');
}

test("a run that left new errors has a row under its turn that opens to them and to what was not checked", () => {
  const open = vi.fn<OpenFile>();
  const { host } = mount(
    <ChatTranscript
      turns={turns}
      runs={run(observed)}
      work={new Map()}
      cwd="/repo"
      scope={scopeFor(server(true).connection)}
      onOpenFile={open}
    />,
  );
  const shown = row(host);
  const toggle = shown?.querySelector<HTMLButtonElement>("button[aria-expanded]");

  expect(toggle?.textContent).toBe("2 new errors in server/modules/code; part not checked");
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");
  expect(host.querySelector('[data-row-key="observation:turn_1"] ~ [data-row-key]')).toBeNull();

  act(() => toggle?.click());

  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  expect([...(shown?.querySelectorAll("li") ?? [])].map((line) => line.textContent)).toEqual([
    "server/modules/code/check.go:120 undefined: greet",
    "server/modules/code/code.go:33 too many arguments in call to greet",
  ]);
  expect(shown?.textContent).toContain(
    "1 file changed during this run. Checked server/modules/code: 41 files.",
  );
  expect(shown?.textContent).toContain(
    "Not checked: golangci-lint: declared in .nyte/code.json, not run: the folder is not trusted",
  );

  act(() => shown?.querySelector<HTMLAnchorElement>("li a")?.click());

  expect(open).toHaveBeenCalledWith("server/modules/code/check.go", { start: 120, end: 120 });
});

test("Send to Agent sends the run's findings once, and the row then says they were sent", async () => {
  const { connection, sent } = server(true);
  const scope = scopeFor(connection);
  const { host, show } = mount(
    <ChatTranscript turns={turns} runs={run(observed)} work={new Map()} scope={scope} />,
  );
  const send = [...(row(host)?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === "Send to Agent",
  );

  expect(send).toBeDefined();
  await act(async () => {
    send?.click();
    await Promise.resolve();
  });

  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ chat: "chat_1", run: "run_1" });
  expect(sent[0]?.id).toMatch(/^entry_/u);

  show(
    <ChatTranscript
      turns={turns}
      runs={run({ ...observed, sent: "entry_sent" })}
      work={new Map()}
      scope={scope}
    />,
  );

  expect(row(host)?.textContent).toContain("Sent to agent");
  expect(row(host)?.textContent).not.toContain("Send to Agent");
});

test("a clean observation, one with nothing new, and a server without the method show no row", () => {
  const scope = scopeFor(server(true).connection);
  const quiet: readonly ChatsObservation[] = [
    {
      ...observed,
      state: "clean",
      findings: [],
      counts: { new: 0, present: 0, unchanged: 0, fixed: 1 },
    },
    { ...observed, findings: [], counts: { new: 0, present: 0, unchanged: 2, fixed: 0 } },
    {
      ...observed,
      state: "unfinished",
      reason: "the check did not end within 1m0s",
      findings: [],
      counts: { new: 0, present: 0, unchanged: 0, fixed: 0 },
    },
  ];

  for (const observation of quiet) {
    const { host } = mount(
      <ChatTranscript turns={turns} runs={run(observation)} work={new Map()} scope={scope} />,
    );

    expect(row(host)?.textContent ?? "").toBe("");
  }

  const none = mount(<ChatTranscript turns={turns} runs={run()} work={new Map()} scope={scope} />);

  expect(row(none.host)).toBeNull();

  const older = mount(
    <ChatTranscript
      turns={turns}
      runs={run(observed)}
      work={new Map()}
      scope={scopeFor(server(false).connection)}
    />,
  );

  expect(row(older.host)?.textContent ?? "").toBe("");
  expect(older.host.textContent).not.toContain("new errors");
});
