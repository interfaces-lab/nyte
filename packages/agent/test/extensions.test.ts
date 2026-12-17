import { randomUUIDv7 } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, expect, test } from "vitest";
import { extensionHost } from "@nyte-ai/sdk/server";
import type {
  ActivityAct,
  ActivityKind,
  ActivityRecord,
  ApiJSON,
  ChatsMessage,
  Extension,
  IdChat,
  IdRun,
  Server,
} from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { browserExtension } from "../src/extensions/browser.ts";
import { canvasExtension } from "../src/extensions/canvas.ts";
import { followMcp } from "../src/extensions/mcp.ts";
import { questionExtension } from "../src/extensions/question.ts";
import { secretsExtension } from "../src/extensions/secrets.ts";
import { webExtension } from "../src/extensions/web/index.ts";

interface Harness {
  readonly rig: TestServer;
  readonly engine: Server;
  readonly hosted: Promise<unknown>;
  readonly site: string;
  readonly closeSite: () => Promise<void>;
}

const searched: { readonly url: string; readonly headers: Headers }[] = [];

let searchReply = (): Response =>
  new Response(
    JSON.stringify({
      results: [{ url: "https://found.test", title: "Found", content: "It was found." }],
    }),
  );

const SEARCH_HOSTS = new Set([
  "mcp.exa.ai",
  "api.tavily.com",
  "mcp.firecrawl.dev",
  "search.parallel.ai",
]);

const routedFetch: typeof globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));

  if (!SEARCH_HOSTS.has(url.hostname)) return globalThis.fetch(input, init);
  searched.push({ url: url.href, headers: new Headers(init?.headers) });

  return searchReply();
};

let webSettings: Readonly<Record<string, ApiJSON>> = {};

function observedWeb(): Extension {
  const web = webExtension(routedFetch);

  return {
    ...web,
    settings(values) {
      webSettings = values;
      web.settings?.(values);
    },
  };
}

function startSite(): Promise<{ readonly site: string; readonly closeSite: () => Promise<void> }> {
  const site = createServer((request, response) => {
    switch (request.url) {
      case "/moved":
        response.writeHead(302, { location: "/page" }).end();
        return;
      case "/page":
        response
          .writeHead(200, { "content-type": "text/html; charset=utf-8" })
          .end(
            '<html><head><title>T</title><script>var hidden = 1;</script></head><body><h1>Hello</h1><p>Read <a href="https://docs.test/">the docs</a>.</p></body></html>',
          );
        return;
      case "/logo.png":
        response
          .writeHead(200, { "content-type": "image/png" })
          .end(Buffer.from([137, 80, 78, 71]));
        return;
      default:
        response.writeHead(404, { "content-type": "text/plain" }).end("no");
    }
  });

  return new Promise((resolve) => {
    site.listen(0, "127.0.0.1", () => {
      const address = site.address();

      if (address === null || typeof address === "string") throw new Error("No port.");
      const { port } = address;

      resolve({
        site: `http://127.0.0.1:${port}`,
        closeSite: () => new Promise((closed) => site.close(() => closed())),
      });
    });
  });
}

const stopping = new AbortController();

const questionTiming = { wait: 120_000 };

let harness: Harness | undefined;

function active(): Harness {
  if (harness === undefined) throw new Error("Test server did not start.");

  return harness;
}

beforeAll(async () => {
  const rig = await startServer();

  const { site, closeSite } = await startSite();
  const host = extensionHost([
    browserExtension(),
    canvasExtension(join(mkdtempSync(join(tmpdir(), "nyte-canvas-")), "canvas")),
    secretsExtension(),
    questionExtension(questionTiming),
    observedWeb(),
  ]);
  const worker = dial(rig.engineSocket, { extension: host.service });
  const engine = dial(rig.engineSocket);
  const hosted = Promise.all([
    host.register(worker, stopping.signal),
    followMcp(worker, host, "test", stopping.signal).catch(() => undefined),
  ]).finally(() => worker.close());

  harness = { rig, engine, hosted, site, closeSite };
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  if (harness === undefined) return;
  await harness.hosted;
  harness.engine.close();
  await harness.closeSite();
  await harness.rig.stop();
});

async function toolNames(): Promise<string[]> {
  const { tools } = await active().engine.call("tools.list", {});

  return tools.flatMap((tool) => (tool.extension === undefined ? [] : [tool.name]));
}

async function whileAnswering<T>(
  kind: ActivityKind,
  act: ActivityAct,
  run: () => Promise<T>,
): Promise<{ readonly record: ActivityRecord; readonly value: T }> {
  const { rig } = active();
  const watch = new AbortController();
  const signal = AbortSignal.any([stopping.signal, watch.signal]);
  const asked = (async (): Promise<ActivityRecord> => {
    for await (const { records } of rig.server.watch("activity.watch", {}, { signal })) {
      const record = records.find((held) => held.kind === kind && held.state === "blocked");

      if (record !== undefined) {
        await rig.server.call("activity.act", { id: record.id, ...act });

        return record;
      }
    }

    throw new Error("activity.watch ended without the request.");
  })();

  void asked.catch(() => undefined);

  try {
    const value = await run();
    const record = await asked;

    return { record, value };
  } finally {
    watch.abort();
    await asked.catch(() => undefined);
  }
}

async function callTool(
  tool: string,
  input: Record<string, unknown>,
): Promise<{ readonly chat: IdChat; readonly run: IdRun; readonly result: ChatsMessage }> {
  const { rig, engine } = active();
  const chat: IdChat = `chat_${randomUUIDv7()}`;

  await rig.server.call("chats.create", { id: chat });
  await rig.server.call("chats.send", { chat, id: `entry_${randomUUIDv7()}`, text: "go" });

  const claim = new AbortController();

  try {
    for await (const claimed of engine.watch(
      "runs.claim",
      { wait: true },
      { signal: claim.signal },
    )) {
      const run = claimed.run.id;

      try {
        await engine.call("runs.append", {
          run,
          id: `entry_${randomUUIDv7()}`,
          parts: [{ type: "tool_call", id: "c1", name: tool, input }],
        });

        const { entry } = await engine.call("tools.call", { run, call: "c1" });

        return { chat, run, result: entry.message };
      } finally {
        await engine.call("runs.finish", { run }).catch(() => undefined);
      }
    }
  } finally {
    claim.abort();
  }

  throw new Error("runs.claim ended without a run.");
}

test("the worker's extensions offer their tools to every run", async () => {
  await expect
    .poll(toolNames)
    .toEqual(
      expect.arrayContaining([
        "browser",
        "canvas_render",
        "canvas_preview",
        "request_secret",
        "question",
        "web_fetch",
        "web_search",
      ]),
    );
});

test("the browser tool runs its action in the browser of the owner's client", async () => {
  await expect.poll(toolNames).toContain("browser");

  const owner = dial(active().rig.socket, {
    browser: {
      async "browser.act"(params) {
        return {
          text: `${params.action} ${JSON.stringify(params.args)} for ${params.chat}`,
          page: "p1",
        };
      },
    },
  });

  try {
    await owner.call("server.version", {});

    const { chat, result } = await callTool("browser", {
      action: "open",
      url: "https://example.com",
    });

    expect(result.outcome ?? "ok").toBe("ok");
    expect(result.parts[0]?.text).toBe(`open {"url":"https://example.com"} for ${chat}\n(page p1)`);
  } finally {
    owner.close();
  }
});

test("canvas_render rejects a non-integer height and draws with an integer height", async () => {
  await expect.poll(toolNames).toContain("canvas_render");

  const { rig, engine } = active();
  const { tools } = await engine.call("tools.list", {});
  const canvasTool = tools.find((tool) => tool.name === "canvas_render");

  expect(canvasTool?.input).toMatchObject({
    properties: {
      height: { type: "integer", minimum: 80, maximum: 2000 },
    },
  });

  const heights: (number | undefined)[] = [];
  const owner = dial(rig.socket, {
    canvas: {
      async "canvas.render"(params) {
        heights.push(params.height);

        return { height: 240 };
      },
      "canvas.preview": () => Promise.reject(new Error("This test draws no previews.")),
    },
  });

  try {
    await owner.call("server.version", {});

    const rejected = await callTool("canvas_render", {
      title: "Chart",
      source: "export default function Chart() { return null; }",
      height: 120.5,
    });

    expect(rejected.result.outcome).toBe("error");
    expect(heights).toEqual([]);

    const drawn = await callTool("canvas_render", {
      title: "Chart",
      source: "export default function Chart() { return null; }",
      height: 300,
    });

    expect(drawn.result.outcome ?? "ok").toBe("ok");
    expect(drawn.result.parts[0]?.text).toMatch(/^Rendered canvas cv_[0-9a-f]+: Chart\.$/u);
    expect(heights).toEqual([300]);

    const canvas = /cv_[0-9a-f]+/u.exec(drawn.result.parts[0]?.text ?? "")?.[0] ?? "";
    const kept = await rig.server.call("canvas.read", { chat: drawn.chat, canvas });

    expect(kept).toMatchObject({ call: "c1", title: "Chart", height: 240, revision: 1 });
  } finally {
    owner.close();
  }
});

test("canvas_render answers what fails to compile or render as the call's error", async () => {
  await expect.poll(toolNames).toContain("canvas_render");

  const owner = dial(active().rig.socket, {
    canvas: {
      async "canvas.render"() {
        return { errors: ["TypeError: rows.map is not a function (main.tsx:2)"] };
      },
      "canvas.preview": () => Promise.reject(new Error("This test draws no previews.")),
    },
  });

  try {
    await owner.call("server.version", {});

    const uncompiled = await callTool("canvas_render", {
      title: "Chart",
      source: 'import fs from "fs"; export default function Chart() { return String(fs); }',
    });

    expect(uncompiled.result.outcome).toBe("error");
    expect(uncompiled.result.parts[0]?.text).toContain("The canvas was not drawn:\nmain.tsx:1:15:");

    const unrendered = await callTool("canvas_render", {
      title: "Chart",
      source: "export default function Chart() { return null; }",
    });
    const text = unrendered.result.parts[0]?.text ?? "";

    expect(unrendered.result.outcome).toBe("error");
    expect(text).toMatch(
      /^Canvas (cv_[0-9a-f]+) failed:\nTypeError: rows\.map is not a function \(main\.tsx:2\)\nFix it by calling canvas_render with canvas "\1"\.$/u,
    );
  } finally {
    owner.close();
  }
});

test("canvas_preview shows the agent its canvas as an image with what the window found", async () => {
  await expect.poll(toolNames).toContain("canvas_preview");

  const themes: (string | undefined)[] = [];
  const owner = dial(active().rig.socket, {
    canvas: {
      "canvas.render": () => Promise.reject(new Error("This test renders nothing.")),
      async "canvas.preview"(params) {
        themes.push(params.theme);

        return {
          image:
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
          heights: { chat: 420, phone: 2400 },
          errors: [{ phase: "render", message: "TypeError: x is undefined (main.tsx:3)" }],
          console: [{ level: "warn", text: "no icon named spark" }],
          findings: [
            {
              rule: "overflow",
              component: "Table",
              measured: 380,
              floor: 358,
              message: "Table is 22 px wider than the canvas",
              fix: "Let a wide table scroll inside a Card",
              widths: [358],
            },
          ],
        };
      },
    },
  });

  try {
    await owner.call("server.version", {});

    const shown = await callTool("canvas_preview", {
      source: "export default function Chart() { return null; }",
      theme: "dark",
    });

    expect(themes).toEqual(["dark"]);
    expect(shown.result.outcome ?? "ok").toBe("ok");
    expect(shown.result.parts[0]?.text).toBe(
      [
        "Preview only; the user has not seen it. The screenshot is the chat-column render.",
        "At 808 px wide (the chat column) it is 420 px tall.",
        "At 358 px wide (a phone) it is 2400 px tall, so it scrolls past 2000 px.",
        "Errors (1):",
        "- render: TypeError: x is undefined (main.tsx:3)",
        "Layout findings (1):",
        "overflow: Let a wide table scroll inside a Card.",
        "- Table is 22 px wider than the canvas (358 px).",
        "Console (1):",
        "- [warn] no icon named spark",
      ].join("\n"),
    );
    expect(shown.result.parts).toContainEqual(
      expect.objectContaining({ type: "file", mime: "image/png" }),
    );

    const uncompiled = await callTool("canvas_preview", {
      source: 'import fs from "fs"; export default function Chart() { return String(fs); }',
    });

    expect(uncompiled.result.outcome).toBe("error");
    expect(uncompiled.result.parts[0]?.text).toContain(
      "The canvas did not compile:\nmain.tsx:1:15:",
    );
    expect(themes).toEqual(["dark"]);
  } finally {
    owner.close();
  }

  const alone = await callTool("canvas_preview", {
    source: "export default function Chart() { return null; }",
  });

  expect(alone.result.outcome ?? "ok").toBe("ok");
  expect(alone.result.parts[0]?.text).toMatch(/^No preview here: .+ Render with canvas_render/u);
});

test("an agent's request for a secret is answered by the owner and kept where only a path shows", async () => {
  await expect.poll(toolNames).toContain("request_secret");

  const { record, value } = await whileAnswering("secret", { text: "hunter2", days: 1 }, () =>
    callTool("request_secret", {
      name: "API_KEY",
      label: "API key",
      reason: "To call the API.",
      url: "https://example.com/keys",
    }),
  );
  const text = value.result.parts[0]?.text ?? "";
  const path = /It is in (.+)\.$/u.exec(text)?.[1];

  expect(record.title).toBe("API key");
  expect(record.url).toBe("https://example.com/keys");
  expect(record.msg).toBe("To call the API.");
  expect(record.actions).toEqual(expect.arrayContaining([{ id: "decline", label: "Decline" }]));
  expect(value.result.outcome ?? "ok").toBe("ok");
  expect(text).not.toContain("hunter2");
  expect(path).toBeDefined();
  expect(readFileSync(path ?? "", "utf8")).toBe("hunter2");
  const { secrets } = await active().rig.server.call("secrets.list", {});
  const key = secrets.find((secret) => secret.name === "API_KEY");
  expect(Date.parse(key?.expires_at ?? "") - Date.parse(key?.updated_at ?? "")).toBe(86_400_000);
});

test("declining a secret request ends the tool call in error without saving a secret", async () => {
  await expect.poll(toolNames).toContain("request_secret");

  const { record, value } = await whileAnswering("secret", { action: "decline" }, () =>
    callTool("request_secret", {
      name: "DECLINED_KEY",
      label: "Declined key",
      reason: "To test declining.",
    }),
  );
  const { secrets } = await active().rig.server.call("secrets.list", {});

  expect(record.title).toBe("Declined key");
  expect(record.actions).toEqual(expect.arrayContaining([{ id: "decline", label: "Decline" }]));
  expect(value.result.outcome).toBe("error");
  expect(value.result.parts[0]?.text ?? "").toMatch(/owner.*declin/iu);
  expect(secrets.some((secret) => secret.name === "DECLINED_KEY")).toBe(false);
});

test("an MCP server the owner adds is started and its tools run on it", async () => {
  const { rig } = active();

  await rig.server.call("mcp.add", {
    name: "fake",
    command: process.execPath,
    args: [join(import.meta.dirname, "fixtures", "fake-mcp-server.mjs")],
  });

  for await (const { servers } of rig.server.watch("mcp.watch", {})) {
    if (servers[0]?.state === "connected") {
      expect(servers[0].tools).toEqual(["mcp__fake__echo_back"]);
      break;
    }
  }

  const { result } = await callTool("mcp__fake__echo_back", { text: "hi" });

  expect(result.parts[0]?.text).toBe("echo: hi");

  await rig.server.call("mcp.remove", { name: "fake" });
  await expect.poll(toolNames).not.toContain("mcp__fake__echo_back");
});

test("question and the web tools show as an ask and as fetches", async () => {
  await expect.poll(toolNames).toEqual(expect.arrayContaining(["question", "web_search"]));

  const { tools } = await active().engine.call("tools.list", {});
  const shown = Object.fromEntries(
    tools.map((tool) => [tool.name, { kind: tool.kind, subject: tool.subject }]),
  );

  expect(shown["question"]).toEqual({ kind: "ask", subject: undefined });
  expect(shown["web_fetch"]).toEqual({ kind: "fetch", subject: "url" });
  expect(shown["web_search"]).toEqual({ kind: "fetch", subject: "query" });
});

test("question asks every question on one record and gives the model the owner's answers", async () => {
  await expect.poll(toolNames).toContain("question");

  const { record, value } = await whileAnswering(
    "question",
    { answers: [["Postgres"], ["Docs", "Tests"], ["  Ship on Friday  "]] },
    () =>
      callTool("question", {
        questions: [
          {
            header: "Database",
            question: "Which database?",
            options: [
              { label: "Postgres", description: "The one we run." },
              { label: "SQLite", description: "" },
            ],
          },
          {
            header: "Extras",
            question: "What else should ship?",
            options: [
              { label: "Tests", description: "Unit tests." },
              { label: "Docs", description: "The README." },
            ],
            multiple: true,
          },
          { header: "When", question: "When should it ship?", options: [] },
        ],
      }),
  );

  expect(record).toMatchObject({
    app: "agent",
    state: "blocked",
    kind: "question",
    title: "Database, Extras, When",
    chat: value.chat,
    run: value.run,
    questions: [
      {
        header: "Database",
        question: "Which database?",
        options: [{ label: "Postgres", description: "The one we run." }, { label: "SQLite" }],
      },
      {
        header: "Extras",
        question: "What else should ship?",
        options: [
          { label: "Tests", description: "Unit tests." },
          { label: "Docs", description: "The README." },
        ],
        multiple: true,
      },
      { header: "When", question: "When should it ship?" },
    ],
  });
  expect(record.actions).toBeUndefined();
  expect(value.result.outcome ?? "ok").toBe("ok");
  expect(value.result.parts[0]?.text).toBe(
    "Which database?: Postgres\nWhat else should ship?: Docs, Tests\nWhen should it ship?: Ship on Friday",
  );
});

test("a dismissed question tells the model to carry on with its own judgment", async () => {
  await expect.poll(toolNames).toContain("question");

  const { value } = await whileAnswering("question", { dismiss: true }, () =>
    callTool("question", {
      questions: [{ header: "Name", question: "What should it be called?", options: [] }],
    }),
  );

  expect(value.result.outcome ?? "ok").toBe("ok");
  expect(value.result.parts[0]?.text).toBe(
    "The user did not answer. Continue with your best judgment and say what you assumed.",
  );
});

test("a question nobody answers in time lets the agent go on, and the late answer reaches the chat", async () => {
  await expect.poll(toolNames).toContain("question");

  const { rig, engine } = active();
  const watch = new AbortController();
  const seen: ActivityRecord[][] = [];
  const following = (async () => {
    for await (const { records } of rig.server.watch(
      "activity.watch",
      {},
      { signal: AbortSignal.any([stopping.signal, watch.signal]) },
    )) {
      seen.push(records.filter((record) => record.kind === "question"));
    }
  })().catch(() => undefined);

  questionTiming.wait = 50;
  try {
    const { chat, run, result } = await callTool("question", {
      questions: [
        {
          header: "Port",
          question: "Which port?",
          options: [
            { label: "3000", description: "" },
            { label: "8080", description: "" },
          ],
        },
      ],
    });

    expect(result.outcome ?? "ok").toBe("ok");
    expect(result.parts[0]?.text).toBe(
      "No answer yet. The question stays open, and the user's answer will arrive as a message. Continue with your best judgment and say what you assumed.",
    );
    await expect
      .poll(() => seen.at(-1))
      .toEqual([expect.objectContaining({ chat, run, state: "blocked", late: true })]);

    const record = seen.at(-1)?.[0];
    if (record === undefined) throw new Error("No late question.");
    await rig.server.call("activity.act", { id: record.id, answers: [["8080"]] });

    const claim = new AbortController();
    for await (const claimed of engine.watch(
      "runs.claim",
      { wait: true },
      { signal: claim.signal },
    )) {
      claim.abort();
      await engine.call("runs.finish", { run: claimed.run.id });
      expect(claimed.chat.id).toBe(chat);
      expect(claimed.history.at(-1)?.message).toMatchObject({
        role: "user",
        parts: [
          { type: "text", text: "The user answered your earlier question:\nWhich port?: 8080" },
        ],
      });
    }
    await expect.poll(() => seen.at(-1)).toEqual([]);
  } finally {
    questionTiming.wait = 120_000;
    watch.abort();
    await following;
  }
});

test("dismissing a late question withdraws it and sends the chat nothing", async () => {
  await expect.poll(toolNames).toContain("question");

  questionTiming.wait = 50;
  try {
    const { rig } = active();
    const { chat, result } = await callTool("question", {
      questions: [{ header: "Name", question: "What should it be called?", options: [] }],
    });

    expect(result.parts[0]?.text).toMatch(/^No answer yet\./u);

    const { record } = await whileAnswering("question", { dismiss: true }, async () => undefined);

    expect(record).toMatchObject({ chat, late: true });

    const { turns, inbox } = await rig.server.call("chats.read", { chat });

    expect(turns).toHaveLength(1);
    expect(inbox ?? []).toEqual([]);
  } finally {
    questionTiming.wait = 120_000;
  }
});

test("question refuses options with the same label before asking anything", async () => {
  await expect.poll(toolNames).toContain("question");

  const { result } = await callTool("question", {
    questions: [
      {
        header: "Pick",
        question: "Which?",
        options: [
          { label: "A", description: "" },
          { label: " A ", description: "" },
        ],
      },
    ],
  });

  expect(result.outcome).toBe("error");
  expect(result.parts[0]?.text).toBe(
    "The input doesn't fit question. Question option labels must be distinct.",
  );
});

test.each([
  {
    tool: "question",
    kind: "question",
    input: { questions: [{ header: "Wait", question: "Will anyone answer?", options: [] }] },
  },
  {
    tool: "request_secret",
    kind: "secret",
    input: { name: "WAITING_KEY", label: "Waiting key", reason: "To test Stop." },
  },
])("stopping the run ends $tool's wait and withdraws its record", async ({ tool, kind, input }) => {
  await expect.poll(toolNames).toContain(tool);

  const { rig } = active();
  const watch = new AbortController();
  const seen: ActivityRecord[][] = [];
  const following = (async () => {
    for await (const { records } of rig.server.watch(
      "activity.watch",
      {},
      { signal: AbortSignal.any([stopping.signal, watch.signal]) },
    )) {
      seen.push(records.filter((record) => record.kind === kind));
    }
  })().catch(() => undefined);

  try {
    const asking = callTool(tool, input);

    void asking.catch(() => undefined);

    await expect.poll(() => seen.at(-1)?.length ?? 0).toBe(1);
    const record = seen.at(-1)?.[0];

    if (record?.chat === undefined || record.run === undefined) throw new Error("No record.");
    await rig.server.call("runs.stop", { chat: record.chat, run: record.run });

    const settled = await asking.then(
      ({ result }) => result,
      (error: unknown) => error,
    );

    expect(settled).toMatchObject({ outcome: "stopped" });
    await expect.poll(() => seen.at(-1)?.length).toBe(0);
  } finally {
    watch.abort();
    await following;
  }
});

test("web_fetch reads a page as markdown, following its redirect", async () => {
  await expect.poll(toolNames).toContain("web_fetch");

  const { site } = active();
  const { result } = await callTool("web_fetch", { url: `${site}/moved` });

  expect(result.outcome ?? "ok").toBe("ok");
  expect(result.parts[0]?.text).toContain("# Hello");
  expect(result.parts[0]?.text).toContain("[the docs](https://docs.test/)");
  expect(result.parts[0]?.text).not.toContain("hidden");

  const raw = await callTool("web_fetch", { url: `${site}/page`, format: "html" });

  expect(raw.result.parts[0]?.text).toContain("<script>var hidden = 1;</script>");
});

test("web_fetch tells the model why a page failed", async () => {
  await expect.poll(toolNames).toContain("web_fetch");

  const { site } = active();
  const missing = await callTool("web_fetch", { url: `${site}/gone` });
  const image = await callTool("web_fetch", { url: `${site}/logo.png` });

  expect(missing.result.outcome).toBe("error");
  expect(missing.result.parts[0]?.text).toBe(`${site}/gone answered HTTP 404 Not Found.`);
  expect(image.result.outcome).toBe("error");
  expect(image.result.parts[0]?.text).toBe(
    `${site}/logo.png is an image (image/png); web_fetch can't show you images yet.`,
  );
});

test("web_search goes to Parallel without a key, then to the provider and key the owner set", async () => {
  await expect.poll(toolNames).toContain("web_search");

  const { rig } = active();
  const structuredContent = {
    results: [{ url: "https://nyte.test", title: "Nyte", excerpts: ["A harness for agents."] }],
  };

  searchReply = () =>
    new Response(
      `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [], structuredContent } })}\n\n`,
    );
  searched.length = 0;

  const keyless = await callTool("web_search", { query: "nyte" });

  expect(keyless.result.outcome ?? "ok").toBe("ok");
  expect(keyless.result.parts[0]?.text).toBe(
    "## [Nyte](https://nyte.test)\n\nA harness for agents.",
  );
  expect(searched.map((sent) => sent.url)).toEqual(["https://search.parallel.ai/mcp"]);

  searchReply = () =>
    new Response(
      JSON.stringify({ results: [{ url: "https://t.test", title: "T", content: "From Tavily." }] }),
    );
  await rig.server.call("settings.set", { id: "web.search.provider", value: "tavily" });
  await rig.server.call("settings.set", { id: "web.search.key.tavily", value: "tv-secret" });
  await expect
    .poll(() => webSettings)
    .toMatchObject({ "web.search.provider": "tavily", "web.search.key.tavily": "tv-secret" });

  const { settings } = await (async () => {
    for await (const listed of rig.server.watch("settings.watch", {})) return listed;
    throw new Error("settings.watch ended.");
  })();
  const key = settings.find((setting) => setting.id === "web.search.key.tavily");

  expect(key).toMatchObject({ type: "secret", source: "web", set: true });
  expect(key?.value).toBeUndefined();

  searched.length = 0;
  const keyed = await callTool("web_search", { query: "nyte" });

  expect(keyed.result.parts[0]?.text).toBe("## [T](https://t.test)\n\nFrom Tavily.");
  expect(searched[0]?.url).toBe("https://api.tavily.com/search");
  expect(searched[0]?.headers.get("authorization")).toBe("Bearer tv-secret");
  expect(keyed.result.parts[0]?.text).not.toContain("tv-secret");

  searchReply = () => new Response("slow down", { status: 429 });
  const limited = await callTool("web_search", { query: "nyte" });

  expect(limited.result.outcome).toBe("error");
  expect(limited.result.parts[0]?.text).toBe(
    "Tavily is rate limiting searches (HTTP 429). Try again later. The owner can set an API key for Tavily in the setting web.search.key.tavily.",
  );
});
