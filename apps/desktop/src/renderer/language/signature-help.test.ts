// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SignatureHelpView } from "./lsp-features.ts";
import { parseSignatureHelp } from "./lsp-features.ts";
import type { LspPosition } from "./lsp.ts";
import { SignatureHelp } from "./signature-help.ts";
import type { SignatureHelpState } from "./signature-help.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const overloads = parseSignatureHelp({
  signatures: [
    { label: "pick(a: number): number", parameters: [{ label: "a: number" }] },
    {
      label: "pick(a: string, b: boolean): string",
      parameters: [{ label: "a: string" }, { label: "b: boolean" }],
    },
  ],
  activeSignature: 0,
});

function setup(answer: (position: LspPosition) => SignatureHelpView | undefined) {
  const requests: {
    position: LspPosition;
    triggerKind: number;
    triggerCharacter?: string;
    active?: { selected: number };
  }[] = [];
  const shown: (SignatureHelpState | undefined)[] = [];
  let caret: LspPosition | undefined = { line: 0, character: 5 };
  const help = new SignatureHelp({
    request: (input) => {
      requests.push(input);
      return Promise.resolve(answer(input.position));
    },
    caret: () => caret,
    anchor: () => new DOMRect(0, 0, 1, 18),
    show: (state) => shown.push(state),
  });

  return {
    help,
    requests,
    shown,
    moveTo: (next: LspPosition | undefined) => {
      caret = next;
    },
  };
}

test("opens on ( and ,, asks again as the call is typed, and closes once the caret leaves it", async () => {
  const view = setup((position) => (position.character < 20 ? overloads : undefined));

  view.help.typed("x");
  expect(view.requests).toEqual([]);

  view.help.typed("(");
  await vi.advanceTimersByTimeAsync(0);
  expect(view.requests[0]).toMatchObject({ triggerKind: 2, triggerCharacter: "(" });
  expect(view.shown.at(-1)?.selected).toBe(0);

  view.help.typed("1");
  view.help.typed("2");
  await vi.advanceTimersByTimeAsync(100);
  expect(view.requests).toHaveLength(2);
  expect(view.requests[1]).toMatchObject({ triggerKind: 3, active: { selected: 0 } });

  view.moveTo({ line: 0, character: 30 });
  view.help.caretMoved();
  await vi.advanceTimersByTimeAsync(100);
  expect(view.shown.at(-1)).toBeUndefined();
});

test("cycles overloads both ways and keeps the pick when it asks again", async () => {
  const view = setup(() => overloads);

  view.help.trigger(1);
  await vi.advanceTimersByTimeAsync(0);
  view.help.cycle(1);
  expect(view.shown.at(-1)?.selected).toBe(1);
  view.help.cycle(1);
  expect(view.shown.at(-1)?.selected).toBe(0);
  view.help.cycle(-1);
  expect(view.shown.at(-1)?.selected).toBe(1);

  view.help.typed(",");
  expect(view.requests.at(-1)).toMatchObject({
    triggerKind: 2,
    triggerCharacter: ",",
    active: { selected: 1 },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(view.shown.at(-1)?.selected).toBe(1);
});

test("a late answer is dropped once the hints close, and nothing opens without a caret", async () => {
  const view = setup(() => overloads);

  view.help.trigger(1);
  view.help.close();
  await vi.advanceTimersByTimeAsync(0);
  expect(view.shown).toEqual([]);

  view.moveTo(undefined);
  view.help.trigger(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(view.requests).toHaveLength(1);
  expect(view.shown).toEqual([]);
});

test("a call that is closed before its hints come opens none", async () => {
  const view = setup((position) => (position.character === 5 ? overloads : undefined));

  view.help.typed("(");
  view.moveTo({ line: 0, character: 6 });
  view.help.typed(")");
  await vi.advanceTimersByTimeAsync(100);
  expect(view.shown.filter((state) => state !== undefined)).toEqual([]);
});
