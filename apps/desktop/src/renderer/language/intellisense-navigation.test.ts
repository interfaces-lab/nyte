// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { CodeAnswer } from "@nyte-ai/sdk/server";
import { describe, expect, test } from "vitest";
import { createNavigation } from "./intellisense-navigation.ts";
import type { LookupMode } from "./intellisense-navigation.ts";
import type { DefinitionTarget, LspPosition } from "./lsp.ts";
import type { IntellisensePopupState } from "./popups.tsx";

const FOLDER = "/repo";

const PATH = "lib/lib.go";

const DECLARED = { line: 6, character: 5 };

const USED = { line: 9, character: 2 };

const COMPLETE: CodeAnswer = { state: "complete", provider: "gopls" };

const at = (path: string, { line, character }: LspPosition) => ({
  uri: `file://${FOLDER}/${path}`,
  range: { start: { line, character }, end: { line, character: character + 4 } },
});

const row = (path: string, { line, character }: LspPosition, declaration = false) => ({
  path,
  line: line + 1,
  column: character + 1,
  text: `use in ${path}`,
  ...(declaration ? { declaration } : {}),
});

type Engine = "language.uses" | "code.references" | false;

function serving(
  input: {
    readonly uses?: readonly unknown[];
    readonly engine?: Engine;
    readonly declared?: unknown;
    readonly path?: string;
    readonly through?: string;
  } = {},
  engine: Engine = input.engine ?? "language.uses",
) {
  const calls: string[] = [];
  const requests: unknown[] = [];
  const { path = PATH, through } = input;
  const went: DefinitionTarget[] = [];
  const searches: {
    readonly signal: AbortSignal | undefined;
    readonly resolve: (value: unknown) => void;
  }[] = [];
  let opening = new AbortController();
  const declared = input.declared ?? at(PATH, DECLARED);
  let popup: IntellisensePopupState | undefined;
  let ticket = 1;
  const results: Readonly<Record<string, unknown>> = {
    "textDocument/definition": declared,
    "textDocument/typeDefinition": declared,
    "textDocument/implementation": declared,
    "textDocument/documentSymbol": [],
    "textDocument/references": input.uses ?? [declared, at(PATH, USED)],
  };
  const stub = {
    supports: (method: string) =>
      method === "language.uses"
        ? engine === method
        : method !== "code.references" || engine !== false,
    call: (
      method: string,
      params: { readonly method?: string },
      options?: { readonly signal?: AbortSignal },
    ): Promise<unknown> => {
      calls.push(params.method ?? method);
      if (method === "language.request") {
        requests.push(params);
        return Promise.resolve({ result: results[params.method ?? ""] });
      }
      if (method !== engine) return Promise.resolve({ text: "" });
      const { promise, resolve } = Promise.withResolvers<unknown>();

      searches.push({ signal: options?.signal, resolve });

      return promise;
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the calls navigation makes, answered by the test
  const connection = stub as unknown as Connection;
  let settled = Promise.withResolvers<void>();
  const fileReq = () => ({
    connection,
    folder: FOLDER,
    path,
    through,
    signal: opening.signal,
  });
  const navigation = createNavigation({
    connection,
    folder: FOLDER,
    path,
    editor: () => undefined,
    through,
    onNavigate: (target) => went.push(target),
    posReq: (position) => ({ ...fileReq(), ...position }),
    fileReq,
    anchorForPosition: () => ({ word: undefined, place: new DOMRect() }),
    runPopupTask: (_place, _busy, _error, task) => {
      opening.abort();
      opening = new AbortController();
      settled = Promise.withResolvers<void>();
      ticket += 1;
      void task(opening.signal, ticket).then(settled.resolve, settled.reject);
    },
    showMessage: (anchor, message, detail) => {
      popup = { kind: "message", anchor, message, detail, busy: false };
    },
    setPopup: (next) => {
      popup = typeof next === "function" ? next(popup) : next;
    },
    closePopup: () => {
      ticket += 1;
      popup = undefined;
      opening.abort();
    },
    popupTicket: () => ticket,
  });

  return {
    calls,
    requests,
    went,
    searches,
    look: (mode: LookupMode, from: LspPosition) => {
      navigation.lookupLocations(mode, from, false);

      return settled.promise;
    },
    answer: async (
      references: readonly unknown[],
      answer: CodeAnswer = COMPLETE,
      search = searches.at(-1),
    ) => {
      const [gap] = answer.unchecked ?? [];
      const why = answer.reason ?? (gap === undefined ? undefined : `${gap.what} (${gap.why})`);

      search?.resolve({
        references,
        answer,
        uses: references,
        others: [],
        state: answer.state,
        why,
      });
      await new Promise((resolve) => {
        setTimeout(resolve);
      });
    },
    shows: () =>
      popup?.kind === "locations"
        ? {
            rows: popup.items.map(({ target }) => `${target.path}:${String(target.line)}`),
            findingMore: popup.findingMore,
            note: popup.note,
          }
        : popup?.kind === "message"
          ? [popup.message, popup.detail]
          : popup?.kind,
    close: () => {
      ticket += 1;
      opening.abort();
    },
  };
}

describe.each(["language.uses", "code.references"] as const)("with %s", (engine) => {
  const editor = (input?: Parameters<typeof serving>[0]) => serving(input, engine);

  test.each<[LookupMode, LspPosition, readonly string[]]>([
    ["definition", USED, ["textDocument/definition"]],
    ["typeDefinition", USED, ["textDocument/typeDefinition"]],
    ["implementation", USED, ["textDocument/implementation"]],
    ["peek", USED, ["textDocument/definition", "files.read", "textDocument/documentSymbol"]],
    ["references", USED, ["textDocument/references", "files.read", engine]],
    [
      "definition",
      DECLARED,
      ["textDocument/definition", "textDocument/references", "files.read", engine],
    ],
  ])(
    "%s at %o asks the language server, and the server only for every use",
    async (mode, from, calls) => {
      const view = editor();

      await view.look(mode, from);
      expect(view.calls).toEqual(calls);
    },
  );

  test("the uses the language server knows are listed at once, and the ones it missed come after them", async () => {
    const view = editor();

    await view.look("references", USED);
    expect(view.shows()).toEqual({
      rows: ["lib/lib.go:7", "lib/lib.go:10"],
      findingMore: true,
      note: undefined,
    });
    await view.answer([row("app/main.go", USED), row(PATH, USED), row(PATH, DECLARED, true)], {
      state: "partial",
      unchecked: [{ what: "a_plan9.go", why: "not loaded by gopls" }],
    });
    expect(view.shows()).toEqual({
      rows: ["lib/lib.go:7", "lib/lib.go:10", "app/main.go:10"],
      findingMore: false,
      note: "Partial. Not checked: a_plan9.go (not loaded by gopls).",
    });
  });

  test("one use is listed while the rest are looked for, and gone to at once on a server that can't look", async () => {
    const uses = [at("app/main.go", USED)];
    const view = editor({ uses });

    await view.look("definition", DECLARED);
    await view.answer([row("app/main.go", USED), row(PATH, DECLARED, true)]);
    expect([view.shows(), view.went]).toEqual([
      { rows: ["app/main.go:10"], findingMore: false, note: undefined },
      [],
    ]);

    const older = serving({ uses, engine: false });

    await older.look("definition", DECLARED);
    expect(older.went.map((target) => target.path)).toEqual(["app/main.go"]);
    expect(older.calls).not.toContain(engine);
    const listed = serving({ engine: false });

    await listed.look("references", USED);
    expect(listed.shows()).toMatchObject({
      note: "Lists only what the language server has loaded: this server can’t search every package",
    });
  });

  test("a full search that could not be made is said, with or without uses to list", async () => {
    const refused: CodeAnswer = { state: "unavailable", reason: "gopls has no view of it" };
    const some = editor();

    await some.look("references", USED);
    await some.answer([], refused);
    expect(some.shows()).toMatchObject({
      rows: ["lib/lib.go:7", "lib/lib.go:10"],
      note: "Lists only what the language server has loaded: gopls has no view of it",
    });

    const none = editor({ uses: [] });

    await none.look("references", USED);
    expect(none.shows()).toEqual({ rows: [], findingMore: true, note: undefined });
    await none.answer([], refused);
    expect(none.shows()).toEqual(["Couldn’t find references", "gopls has no view of it"]);
  });

  test("closing the list cancels the full search", async () => {
    const view = editor();

    await view.look("references", USED);
    expect(view.searches[0]?.signal?.aborted).toBe(false);
    view.close();
    expect(view.searches[0]?.signal?.aborted).toBe(true);
    await view.answer([row("app/main.go", USED)]);
    expect(view.shows()).toMatchObject({ rows: ["lib/lib.go:7", "lib/lib.go:10"] });
  });

  test("an answer that comes after another lookup has begun is not added to its list", async () => {
    const view = editor();

    await view.look("references", USED);
    await view.look("references", DECLARED);
    await view.answer([row("app/main.go", USED)], COMPLETE, view.searches[0]);
    expect(view.shows()).toEqual({
      rows: ["lib/lib.go:7", "lib/lib.go:10"],
      findingMore: true,
      note: undefined,
    });
  });
});

describe("outside the folder", () => {
  const LIBRARY = "/go/src/testing/testing.go";

  test("a definition is gone to", async () => {
    const view = serving({ declared: { ...at(PATH, DECLARED), uri: `file://${LIBRARY}` } });

    await view.look("definition", USED);
    expect(view.went.map(({ path, line }) => [path, line])).toEqual([[LIBRARY, 7]]);
  });

  test("a file's uses are asked of the server of the file that led there, and said to be what it has loaded", async () => {
    const view = serving({ path: LIBRARY, through: PATH });

    await view.look("references", USED);
    expect(view.requests[0]).toMatchObject({
      path: PATH,
      params: { textDocument: { uri: `file://${LIBRARY}` } },
    });
    expect(view.calls).not.toContain("language.uses");
    expect(view.shows()).toMatchObject({
      note: "Lists only what the language server has loaded: this file is outside the folder",
    });
  });
});
