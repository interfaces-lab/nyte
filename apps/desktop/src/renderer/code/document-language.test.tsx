// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { codeLanguage } from "../editing/code-languages.ts";
import { chooseFileLanguage } from "../editing/file-languages.ts";
import { DocumentView } from "./document.tsx";
import { deviceSettings } from "./settings/device.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function until(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal === undefined || signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

function scripted() {
  const asked: string[] = [];
  const assigns: { readonly language?: string; readonly answer: () => void }[] = [];
  const listeners = new Set<() => void>();
  let state: unknown = { kind: "open", server: { started_at: "monday" } };
  const stub = {
    state: {
      get: () => state,
      subscribe: (listener: () => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    },
    supports: () => true,
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      if (method === "documents.open") yield { version: 1, text: "let a = 1\n", disk: "d" };
      await until(call?.signal);
    },
    call: (method: string, params: { language?: string; method?: string }) => {
      asked.push(method === "language.request" ? (params.method ?? "") : method);
      if (method === "language.assign") {
        const answer = Promise.withResolvers<null>();

        assigns.push({ language: params.language, answer: () => answer.resolve(null) });

        return answer.promise;
      }
      if (method === "language.request") return Promise.resolve({ result: [] });
      if (method === "language.tokens") {
        return Promise.resolve({ types: [], modifiers: [], data: [] });
      }
      if (method === "language.status") return Promise.resolve({ servers: [] });

      return Promise.resolve({ version: 2 });
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watches and calls a document makes
    connection: stub as unknown as Connection,
    asked,
    assigns,
    restart: (): void => {
      state = { kind: "open", server: { started_at: "tuesday" } };
      for (const listener of listeners) listener();
    },
  };
}

let unmount = (): void => undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});

afterEach(() => {
  unmount();
  chooseFileLanguage("/repo/a.ts", undefined);
  vi.useRealTimers();
  document.body.innerHTML = "";
});

async function show(connection: Connection): Promise<void> {
  const root = createRoot(document.body.appendChild(document.createElement("div")));

  await act(async () => {
    root.render(
      <DocumentView
        connection={connection}
        folder="/repo"
        path="a.ts"
        settings={deviceSettings}
        onState={() => undefined}
        onDiagnostics={() => undefined}
        onOpened={() => undefined}
      />,
    );
  });
  unmount = () => act(() => root.unmount());
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
}

test("a server that restarted is told again the language chosen for an open file", async () => {
  const server = scripted();

  chooseFileLanguage("/repo/a.ts", codeLanguage("javascript"));
  await show(server.connection);
  await settle();
  expect(server.assigns.map(({ language }) => language)).toEqual(["javascript"]);
  for (const { answer } of server.assigns) answer();
  await settle();

  act(() => server.restart());
  await settle();

  expect(server.assigns.map(({ language }) => language)).toEqual(["javascript", "javascript"]);
});

test("the outline is asked again once the server serves the file as the language chosen for it", async () => {
  const server = scripted();

  await show(server.connection);
  await settle();
  for (const { answer } of server.assigns) answer();
  await settle();
  const before = server.asked.filter((method) => method === "textDocument/documentSymbol").length;

  act(() => chooseFileLanguage("/repo/a.ts", codeLanguage("javascript")));
  await settle();
  server.assigns.at(-1)?.answer();
  await settle();

  expect(server.assigns.map(({ language }) => language)).toEqual([undefined, "javascript"]);
  expect(server.asked.filter((method) => method === "textDocument/documentSymbol").length).toBe(
    before + 1,
  );
});

test("a file's colours and outline are asked once the server serves it as the language chosen for it", async () => {
  const server = scripted();

  chooseFileLanguage("/repo/a.ts", codeLanguage("javascript"));
  await show(server.connection);
  await settle();

  expect(server.assigns).toHaveLength(1);
  expect(server.asked).not.toContain("language.tokens");
  expect(server.asked).not.toContain("textDocument/documentSymbol");
});
