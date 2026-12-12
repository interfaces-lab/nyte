import "../../test/window-bridge.ts";
import type { PostRenderPhase } from "@nyte-ai/ui/diffs";
import { Editor } from "@nyte-ai/ui/diffs/edit";
import type { EditorOptions, EditorType } from "@nyte-ai/ui/diffs/edit";
import { CodeView, EditProvider } from "@nyte-ai/ui/diffs/react";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { editorHighlighterOptions } from "@nyte-ai/ui/worker-pool";
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import "../theme/global.css";
import { editorViewOptions } from "../editor/editor-view-options.ts";
import { editorSemanticColors, SemanticColoring } from "./semantic-paint.ts";
import { semanticColor } from "./semantic-tokens.ts";
import type { EncodedSemanticTokens } from "./semantic-tokens.ts";

const PATH = "/fixture/wrap.go";

const SOURCE = [
  "package main",
  "",
  'import "strings"',
  "",
  "type box struct{ label string }",
  "",
  "func wrap(name string) box {",
  "\treturn box{label: strings.ToUpper(name)}",
  "}",
  "",
].join("\n");

const TYPES = ["namespace", "type", "property", "parameter", "function"];

const KINDS = new Map([
  ["strings", "namespace"],
  ["box", "type"],
  ["label", "property"],
  ["name", "parameter"],
  ["wrap", "function"],
  ["ToUpper", "function"],
]);

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function paint(): Promise<void> {
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

async function until<T>(read: () => T | null | undefined | false, what: string): Promise<T> {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    const value = read();

    if (value !== null && value !== undefined && value !== false) return value;
    await paint();
  }

  throw new Error(`Timed out waiting for ${what}`);
}

function encode(text: string): EncodedSemanticTokens {
  const data: number[] = [];
  let lastLine = 0;
  let lastCharacter = 0;

  for (const [line, lineText] of text.split("\n").entries()) {
    for (const match of lineText.matchAll(/[A-Za-z_]\w*/gu)) {
      const type = KINDS.get(match[0]);

      if (type === undefined) continue;
      const character = match.index;

      data.push(
        line - lastLine,
        line === lastLine ? character - lastCharacter : character,
        match[0].length,
        TYPES.indexOf(type),
        0,
      );
      lastLine = line;
      lastCharacter = character;
    }
  }

  return { types: TYPES, modifiers: [], data };
}

function painted(): string[] {
  const found: string[] = [];

  CSS.highlights.forEach((highlight, name) => {
    if (!name.startsWith("nyte-semantic-")) return;

    highlight.forEach((range) => {
      const live = document.createRange();

      live.setStart(range.startContainer, range.startOffset);
      live.setEnd(range.endContainer, range.endOffset);
      const line = range.startContainer.parentElement
        ?.closest("[data-line]")
        ?.getAttribute("data-line");

      found.push(`${line ?? "?"}:${live.toString()}@#${name.slice("nyte-semantic-".length)}`);
    });
  });

  return found.toSorted();
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });

  return { promise, resolve };
}

export async function run(): Promise<string> {
  const viewer = createRef<CodeViewHandle<undefined, undefined>>();
  const container = document.createElement("div");
  container.style.cssText =
    "position:fixed;top:40px;left:40px;display:flex;width:620px;height:320px";
  document.body.append(container);
  const highlighter = editorHighlighterOptions();
  const editor = (): Editor<"file"> | undefined => {
    const found = viewer.current?.getEditor(PATH);

    return found instanceof Editor && found.type === "file" ? found : undefined;
  };
  let held: { readonly answer: ReturnType<typeof deferred<EncodedSemanticTokens>> } | undefined;
  let fetches = 0;

  const semantic = new SemanticColoring({
    fetch: async () => {
      fetches += 1;
      const answer = encode(editor()?.getText() ?? "");

      if (held === undefined) return answer;
      const waiting = held.answer;

      held = undefined;
      await waiting.promise;

      return answer;
    },
    flush: async () => undefined,
    version: () => editor()?.getEditState()?.document.version,
    lineText: (line) => editor()?.getLineText(line),
    colors: () => editorSemanticColors({ mode: "light", theme: highlighter.theme }),
  });

  createRoot(container).render(
    <EditProvider
      createEditor={<EType extends EditorType>(
        type: EType,
        options: EditorOptions<EType, undefined, undefined>,
        key?: string,
      ) => new Editor(type, options, key)}
    >
      <CodeView
        ref={viewer}
        initialItems={[
          {
            id: PATH,
            type: "file",
            edit: true,
            file: { name: "wrap.go", contents: SOURCE, cacheKey: PATH },
          },
        ]}
        options={{
          ...editorViewOptions({
            theme: "light",
            lineNumbers: true,
            wordWrap: false,
            codeFontSize: 15,
            highlighter,
          }),
          useTokenTransformer: true,
          onPostRender: (...[node, , phase]: [HTMLElement, unknown, PostRenderPhase]) => {
            if (phase !== "unmount") semantic.attach(node);
          },
        }}
        onItemEditChange={(event) => semantic.edited(event.changes)}
        style={{ flex: 1, height: "100%", minWidth: 0, minHeight: 0, overflow: "auto" }}
      />
    </EditProvider>,
  );

  const colors = await until(
    () => editorSemanticColors({ mode: "light", theme: highlighter.theme }),
    "the editor theme",
  );
  const color = (type: string): string => {
    const found = semanticColor(colors.colors, { type, modifiers: [] });

    if (found === undefined) throw new Error(`The editor theme has no color for ${type}.`);

    return found;
  };

  const first = await until(() => painted().length >= 8 && painted(), "the first paint");
  const expected = [
    `3:strings@${color("namespace")}`,
    `5:box@${color("type")}`,
    `5:label@${color("property")}`,
    `7:wrap@${color("function")}`,
    `7:name@${color("parameter")}`,
    `7:box@${color("type")}`,
    `8:box@${color("type")}`,
    `8:label@${color("property")}`,
    `8:strings@${color("namespace")}`,
    `8:ToUpper@${color("function")}`,
    `8:name@${color("parameter")}`,
  ].toSorted();

  check(
    JSON.stringify(first) === JSON.stringify(expected),
    `painted ${JSON.stringify(first)}, want ${JSON.stringify(expected)}`,
  );

  const current = editor();

  if (current === undefined) throw new Error("The editor is gone.");
  current.applyEdits([
    {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      newText: "// top\n",
    },
  ]);
  await paint();
  await paint();
  const shifted = painted();

  check(
    shifted.includes(`9:strings@${color("namespace")}`) &&
      !shifted.some((entry) => entry.startsWith("1:")),
    `right after a line went in above, painted ${JSON.stringify(shifted)}; want every name a line lower`,
  );

  const answer = deferred<EncodedSemanticTokens>();
  held = { answer };
  const asked = fetches;

  await until(() => fetches > asked, "the refresh after the edit");
  current.applyEdits([
    {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      newText: "// again\n",
    },
  ]);
  answer.resolve(encode(""));
  await paint();
  await paint();
  const afterStale = painted();

  check(
    afterStale.includes(`10:strings@${color("namespace")}`) &&
      afterStale.every((entry) =>
        KINDS.has(entry.slice(entry.indexOf(":") + 1, entry.indexOf("@"))),
      ),
    `an answer for the text before the second edit was painted: ${JSON.stringify(afterStale)}`,
  );
  await until(() => fetches > asked + 1, "the refresh after the second edit");
  const settled = await until(
    () => painted().includes(`10:strings@${color("namespace")}`) && painted(),
    "tokens for the text after both edits",
  );

  check(
    settled.every((entry) => KINDS.has(entry.slice(entry.indexOf(":") + 1, entry.indexOf("@")))),
    `tokens answered for older text were painted over newer text: ${JSON.stringify(settled)}`,
  );

  semantic.dispose();
  check(painted().length === 0, `disposing left ${JSON.stringify(painted())} painted`);

  return "passed";
}
