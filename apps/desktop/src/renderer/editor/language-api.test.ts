import assert from "node:assert/strict";
import type { Connection } from "@nyte-ai/sdk/connect";
import { describe, test } from "vitest";
import { languageApi } from "./language-api.ts";

const folder = "/work";

function serving(answers: Readonly<Record<string, unknown>>) {
  const asked: { readonly method: string; readonly params: unknown }[] = [];

  const call = (method: string, params: { readonly method: string; readonly params: unknown }) => {
    asked.push({ method: params.method, params: params.params });

    return Promise.resolve({ result: answers[params.method] });
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a fake with only the language.request call the API makes
  return { connection: { call } as unknown as Connection, asked };
}

describe("language API over language.request", () => {
  test("a completion is read from LSP items, with its edit range, plain text and resolve token", async () => {
    const { connection, asked } = serving({
      "textDocument/completion": {
        isIncomplete: true,
        items: [
          {
            label: "distance",
            kind: 3,
            detail: "(from: Point, to: Point) => number",
            sortText: "1",
            textEdit: {
              range: { start: { line: 2, character: 4 }, end: { line: 2, character: 6 } },
              newText: "distance",
            },
            tags: [1],
          },
          { label: "log", insertText: "log(${1:message})$0", insertTextFormat: 2 },
        ],
      },
    });

    const list = await languageApi(connection, folder).completion({
      path: "/work/src/main.ts",
      position: { line: 2, utf16Column: 6 },
      trigger: { kind: "character", character: "." },
    });

    assert.equal(list.incomplete, true);
    assert.deepEqual(asked[0]?.params, {
      textDocument: { uri: "file:///work/src/main.ts" },
      position: { line: 2, character: 6 },
      context: { triggerKind: 2, triggerCharacter: "." },
    });

    const [distance, log] = list.items;

    assert.equal(distance?.kind, "function");
    assert.equal(distance?.type, "(from: Point, to: Point) => number");
    assert.equal(distance?.deprecated, true);
    assert.deepEqual(distance?.insert.replace, {
      start: { line: 2, utf16Column: 4 },
      end: { line: 2, utf16Column: 6 },
    });
    assert.deepEqual(distance?.resolve, { kind: "completion", answer: 1, item: 0 });
    assert.equal(log?.insert.text, "log(message)");
    assert.deepEqual(log?.insert.stops, [
      { utf16Start: 4, utf16Length: 7 },
      { utf16Start: 12, utf16Length: 0 },
    ]);
  });

  test("definitions read Locations and LocationLinks as absolute paths", async () => {
    const { connection } = serving({
      "textDocument/definition": [
        {
          targetUri: "file:///work/src/shapes%20copy.ts",
          targetRange: { start: { line: 0, character: 0 }, end: { line: 9, character: 1 } },
          targetSelectionRange: {
            start: { line: 7, character: 16 },
            end: { line: 7, character: 24 },
          },
        },
      ],
      "textDocument/typeDefinition": {
        uri: "file:///work/src/shapes.ts",
        range: { start: { line: 1, character: 17 }, end: { line: 1, character: 22 } },
      },
    });
    const api = languageApi(connection, `${folder}/a`);
    const at = { path: "/work/a/main.ts", position: { line: 0, utf16Column: 0 } };

    assert.deepEqual(await api.definition(at), [
      {
        path: "/work/src/shapes copy.ts",
        range: { start: { line: 7, utf16Column: 16 }, end: { line: 7, utf16Column: 24 } },
      },
    ]);
    assert.deepEqual(
      (await api.typeDefinition(at)).map((place) => place.path),
      ["/work/src/shapes.ts"],
    );
  });

  test("hover markdown keeps code fences, and a rename that makes files is refused", async () => {
    const { connection } = serving({
      "textDocument/hover": {
        contents: [{ language: "typescript", value: "const origin: Point" }, "The start."],
      },
      "textDocument/rename": {
        documentChanges: [{ kind: "create", uri: "file:///work/new.ts" }],
      },
    });
    const api = languageApi(connection, `${folder}/b`);
    const at = { path: "/work/b/main.ts", position: { line: 3, utf16Column: 6 } };

    assert.equal(
      (await api.hover(at))?.markdown,
      "```typescript\nconst origin: Point\n```\n\nThe start.",
    );
    assert.equal((await api.rename({ ...at, name: "start" })).kind, "refused");
  });
});
