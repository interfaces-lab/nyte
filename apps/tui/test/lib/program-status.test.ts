import { expect, test } from "bun:test";
import { CLEARED, encode, readProgramStatus } from "../../src/lib/program-status.ts";
import type { ProgramState, ProgramStatus, RunFacts } from "../../src/lib/program-status.ts";

const CASES: readonly (readonly [string, ProgramStatus, string])[] = [
  [
    "idle without a title",
    { state: "idle", title: null, msg: "Ready" },
    "\u001B]7501;state=idle:app=nyte:msg=UmVhZHk=\u001B\\",
  ],
  [
    "working with the chat's title",
    { state: "working", title: "Fix the build", msg: "Working" },
    "\u001B]7501;state=working:app=nyte:title=Rml4IHRoZSBidWlsZA==:msg=V29ya2luZw==\u001B\\",
  ],
  [
    "blocked on a permission",
    { state: "blocked", kind: "permission", title: null, msg: "Run bash: rm -rf dist" },
    "\u001B]7501;state=blocked:kind=permission:app=nyte:msg=UnVuIGJhc2g6IHJtIC1yZiBkaXN0\u001B\\",
  ],
  [
    "blocked on a question",
    { state: "blocked", kind: "question", title: "Fix the build", msg: "Pick a branch" },
    "\u001B]7501;state=blocked:kind=question:app=nyte:title=Rml4IHRoZSBidWlsZA==:msg=UGljayBhIGJyYW5jaA==\u001B\\",
  ],
  [
    "blocked on a sign-in",
    { state: "blocked", kind: "auth", title: null, msg: "Sign in to Anthropic" },
    "\u001B]7501;state=blocked:kind=auth:app=nyte:msg=U2lnbiBpbiB0byBBbnRocm9waWM=\u001B\\",
  ],
  [
    "done",
    { state: "done", title: null, msg: "Finished" },
    "\u001B]7501;state=done:app=nyte:msg=RmluaXNoZWQ=\u001B\\",
  ],
  [
    "an error's lines folded into one",
    { state: "error", title: null, msg: "Provider overloaded:\n\tretry later" },
    "\u001B]7501;state=error:app=nyte:msg=UHJvdmlkZXIgb3ZlcmxvYWRlZDogcmV0cnkgbGF0ZXI=\u001B\\",
  ],
  [
    "UTF-8 text and a blank title",
    { state: "idle", title: "  ", msg: "Héllo — ünïcode" },
    "\u001B]7501;state=idle:app=nyte:msg=SMOpbGxvIOKAlCDDvG7Dr2NvZGU=\u001B\\",
  ],
];

test.each(CASES)("OSC 7501 encodes %s", (_name, status, bytes) => {
  expect(encode(status)).toBe(bytes);
});

function parseBySpecGrammar(report: string): Map<string, string> {
  const [opener, closer] = ["\u001B]7501;", "\u001B\\"];

  if (!report.startsWith(opener) || !report.endsWith(closer)) {
    throw new Error("Not an OSC 7501 report");
  }
  const body = report.slice(opener.length, -closer.length);

  return new Map(
    body.split(":").map((pair) => {
      const [, key, value] = /^([a-z]{1,16})=([A-Za-z0-9_.,+/=-]*)$/u.exec(pair) ?? [];

      if (key === undefined || value === undefined) throw new Error(`Malformed pair ${pair}`);

      return [key, value];
    }),
  );
}

const decoded = (value: string | undefined): string =>
  Buffer.from(value ?? "", "base64").toString();

test("every C0, DEL and C1 control character is taken out of msg and title", () => {
  const controls = [
    ...Array.from({ length: 0x20 }, (_, code) => code),
    ...Array.from({ length: 0x21 }, (_, code) => 0x7f + code),
  ].map((code) => String.fromCodePoint(code));

  const report = parseBySpecGrammar(
    encode({ state: "error", title: `a${controls.join("b")}c`, msg: `x${controls.join("y")}z` }),
  );

  expect(decoded(report.get("title"))).not.toMatch(/\p{Cc}/u);
  expect(decoded(report.get("msg"))).not.toMatch(/\p{Cc}/u);
  expect(decoded(report.get("msg")).startsWith("x y")).toBe(true);
});

test("a long msg and title are cut to the spec's limits, on a character boundary", () => {
  const report = encode({
    state: "blocked",
    kind: "permission",
    title: "é".repeat(500),
    msg: "日本語".repeat(2000),
  });

  const pairs = parseBySpecGrammar(report);
  const title = pairs.get("title") ?? "";
  const msg = pairs.get("msg") ?? "";

  expect(title.length).toBeLessThanOrEqual(256);
  expect(Buffer.from(title, "base64").length).toBeLessThanOrEqual(192);
  expect(msg.length).toBeLessThanOrEqual(2732);
  expect(Buffer.from(msg, "base64").length).toBeLessThanOrEqual(2048);
  expect(decoded(title)).toMatch(/^é+…$/u);
  expect(decoded(msg)).toMatch(/^(日本語)*日?本?…$/u);
  expect(Buffer.byteLength(report)).toBeLessThanOrEqual(4096);
});

test("text at the limit is sent whole", () => {
  const pairs = parseBySpecGrammar(
    encode({ state: "idle", title: "t".repeat(192), msg: "m".repeat(2048) }),
  );

  expect(decoded(pairs.get("title"))).toBe("t".repeat(192));
  expect(decoded(pairs.get("msg"))).toBe("m".repeat(2048));
});

test("kind goes only with blocked, and a report with nothing to say sends no msg", () => {
  expect(parseBySpecGrammar(encode({ state: "working", title: null, msg: " \n " }))).toEqual(
    new Map([
      ["state", "working"],
      ["app", "nyte"],
    ]),
  );
});

test("clear addresses the root record", () => {
  expect(CLEARED).toBe("\u001B]7501;state=clear\u001B\\");
});

const RUNS: readonly (readonly [string, RunFacts, ProgramState])[] = [
  ["no run yet", { running: false, last: null }, { state: "idle", msg: "Ready" }],
  ["a run in flight", { running: true, last: null }, { state: "working", msg: "Working" }],
  [
    "a run in flight after a failed one",
    { running: true, last: { end: "failed", failure: "boom", seen: false } },
    { state: "working", msg: "Working" },
  ],
  [
    "a finished run nobody has looked at",
    { running: false, last: { end: "completed", failure: null, seen: false } },
    { state: "done", msg: "Finished" },
  ],
  [
    "a finished run the user saw",
    { running: false, last: { end: "completed", failure: null, seen: true } },
    { state: "idle", msg: "Ready" },
  ],
  [
    "a run the user stopped",
    { running: false, last: { end: "stopped", failure: null, seen: false } },
    { state: "idle", msg: "Ready" },
  ],
  [
    "a failed run",
    { running: false, last: { end: "failed", failure: "Provider overloaded", seen: true } },
    { state: "error", msg: "Provider overloaded" },
  ],
  [
    "a failed run with no reason",
    { running: false, last: { end: "failed", failure: null, seen: false } },
    { state: "error", msg: "Failed" },
  ],
];

test.each(RUNS)("%s reads as its state", (_name, run, status) => {
  expect(readProgramStatus(run)).toEqual(status);
});
