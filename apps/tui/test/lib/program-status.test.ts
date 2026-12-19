import { expect, test } from "bun:test";
import { encode, readProgramStatus } from "../../src/lib/program-status.ts";

function pairs(sequence: string): ReadonlyMap<string, string> {
  expect(sequence.startsWith("\u001B]7501;")).toBe(true);
  expect(sequence.endsWith("\u001B\\")).toBe(true);
  const body = sequence.slice("\u001B]7501;".length, -"\u001B\\".length);

  return new Map(
    body
      .split(":")
      .map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]),
  );
}

function ended(end: "completed" | "stopped", seen: boolean): string {
  return readProgramStatus({ running: false, doing: null, last: { end, failure: null, seen } })
    .state;
}

const text = (value: string | undefined): string => Buffer.from(value ?? "", "base64").toString();

test("a report carries only keys and values the protocol's character set allows", () => {
  const body = encode({
    state: "blocked",
    kind: "permission",
    title: "Fix: the build",
    msg: "Run rm -rf build?",
    server: "server_01a28665-ee7b-796c-acb0-2fc5bcb06818",
  }).slice("\u001B]7501;".length, -"\u001B\\".length);

  expect(body).toMatch(/^(?:[a-z]+=[A-Za-z0-9_.,+/=-]*)(?::[a-z]+=[A-Za-z0-9_.,+/=-]*)*$/u);
  expect(
    pairs(
      encode({ state: "blocked", kind: "permission", title: null, msg: "Go?", server: null }),
    ).get("kind"),
  ).toBe("permission");
});

test("text is folded to one line, since a terminal drops a report whose text holds a control character", () => {
  const sent = pairs(
    encode({
      state: "error",
      title: "A\tchat",
      msg: "line one\nline two\u0007",
      server: null,
    }),
  );

  expect(text(sent.get("title"))).toBe("A chat");
  expect(text(sent.get("msg"))).toBe("line one line two");
});

test("text past the protocol's limits is cut to fit, since a terminal drops a report that passes one", () => {
  const sent = pairs(
    encode({ state: "done", title: "é".repeat(500), msg: "x".repeat(5000), server: null }),
  );

  expect(sent.get("title")?.length).toBeLessThanOrEqual(256);
  expect(Buffer.byteLength(text(sent.get("title")))).toBeLessThanOrEqual(192);
  expect(sent.get("msg")?.length).toBeLessThanOrEqual(2732);
  expect(text(sent.get("msg")).endsWith("…")).toBe(true);
});

test("a report names the Nyte server whose chat it reports, so that server's terminal leaves it out", () => {
  const server = "server_01a28665-ee7b-796c-acb0-2fc5bcb06818";

  expect(pairs(encode({ state: "done", title: null, msg: "Finished", server })).get("server")).toBe(
    server,
  );
});

test("a working run says the step it is on", () => {
  expect(readProgramStatus({ running: true, doing: "Ran pnpm test", last: null })).toEqual({
    state: "working",
    msg: "Ran pnpm test",
  });
  expect(readProgramStatus({ running: true, doing: null, last: null }).msg).toBe("Working");
});

test("a stopped run reads as idle, and a finished one as done until it is seen", () => {
  expect(ended("stopped", false)).toBe("idle");
  expect(ended("completed", false)).toBe("done");
  expect(ended("completed", true)).toBe("idle");
});
