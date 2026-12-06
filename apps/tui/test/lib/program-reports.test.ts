import { expect, test } from "bun:test";
import { createProgramReports } from "../../src/lib/program-reports.ts";
import { encodeResume } from "../../src/lib/program-resume.ts";
import type { ResumeReport } from "../../src/lib/program-resume.ts";
import { CLEARED, encode } from "../../src/lib/program-status.ts";

const TOKEN = "dummy-token-replace-me";

function terminal(options: { readonly token?: string | null } = {}) {
  const written: string[] = [];
  const clock = { ms: 1_795_543_200_000 };
  let lost = false;

  const reports = createProgramReports({
    write(bytes) {
      if (lost) throw new Error("NativeSession is closing or disposed");
      written.push(bytes);
    },
    token: options.token === undefined ? TOKEN : options.token,
    pid: 74_877,
    windows: false,
    now: () => clock.ms,
  });

  return {
    reports,
    written,
    clock,
    lose: () => (lost = true),
    resumes: () => written.filter((bytes) => bytes.startsWith("\u001B]7577;")),
  };
}

const chat = (id: string): ResumeReport => ({
  kind: "command",
  argv: ["nyte", "--session", id],
  cwd: "/work",
});

function at(time: number, report: ResumeReport): string {
  const encoded = encodeResume(report, { pid: 74_877, time, token: TOKEN, windows: false });

  if (encoded === null) throw new Error("The report can't be encoded");

  return encoded;
}

const IDLE = { state: "idle", title: null, msg: "Ready" } as const;
const WORKING = { state: "working", title: null, msg: "Working" } as const;

test("status goes out when it changes and not when it repeats", () => {
  const { reports, written } = terminal();

  reports.status(IDLE);
  reports.status(IDLE);
  reports.status(WORKING);
  reports.status({ ...WORKING });

  expect(written).toEqual([encode(IDLE), encode(WORKING)]);
});

test("without the terminal's token, nothing is reported for resume", () => {
  const { reports, written } = terminal({ token: null });

  reports.resume(chat("a"));
  reports.regained();
  reports.end("user");

  expect(written).toEqual([]);
});

test("the resume command is reported when the chat changes and not when it repeats", () => {
  const { reports, resumes } = terminal();

  reports.resume({ kind: "command", argv: ["nyte"], cwd: "/work" });
  reports.resume(chat("a"));
  reports.resume(chat("a"));
  reports.resume(chat("b"));

  expect(resumes()).toEqual([
    at(1_795_543_200, { kind: "command", argv: ["nyte"], cwd: "/work" }),
    at(1_795_543_200, chat("a")),
    at(1_795_543_200, chat("b")),
  ]);
});

test("each report is built with the time it is sent at", () => {
  const { reports, resumes, clock } = terminal();

  reports.resume(chat("a"));
  clock.ms += 90_000;
  reports.resume(chat("b"));

  expect(resumes()).toEqual([at(1_795_543_200, chat("a")), at(1_795_543_290, chat("b"))]);
});

test("a clock set back doesn't date a report before the one sent last", () => {
  const { reports, resumes, clock } = terminal();

  reports.resume(chat("a"));
  clock.ms -= 30_000;
  reports.resume(chat("b"));

  expect(resumes()).toEqual([at(1_795_543_200, chat("a")), at(1_795_543_200, chat("b"))]);
});

test("getting the terminal back sends the status and the resume command again, newly dated", () => {
  const { reports, written, clock } = terminal();

  reports.status(WORKING);
  reports.resume(chat("a"));
  clock.ms += 300_000;
  reports.regained();

  expect(written).toEqual([
    encode(WORKING),
    at(1_795_543_200, chat("a")),
    encode(WORKING),
    at(1_795_543_500, chat("a")),
  ]);
});

test("getting the terminal back with nothing reported sends nothing", () => {
  const { reports, written } = terminal();

  reports.regained();

  expect(written).toEqual([]);
});

test("a command the protocol can't carry clears the one before it", () => {
  const { reports, resumes } = terminal();

  reports.resume(chat("a"));
  reports.resume({ kind: "command", argv: ["nyte", "--session", "a\nb"], cwd: "/work" });

  expect(resumes()).toEqual([at(1_795_543_200, chat("a")), at(1_795_543_200, { kind: "clear" })]);
});

test("when the user ends the program, the status and the resume record are cleared", () => {
  const { reports, written } = terminal();

  reports.status(WORKING);
  reports.resume(chat("a"));
  reports.end("user");

  expect(written.slice(2)).toEqual([CLEARED, at(1_795_543_200, { kind: "clear" })]);
});

test("on SIGHUP, SIGTERM, a lost terminal or a crash, the resume record is left in place", () => {
  const { reports, written, resumes } = terminal();

  reports.status(WORKING);
  reports.resume(chat("a"));
  reports.end("other");

  expect(resumes()).toEqual([at(1_795_543_200, chat("a"))]);
  expect(written.at(-1)).toBe(CLEARED);
});

test("ending with nothing reported writes nothing", () => {
  const { reports, written } = terminal();

  reports.end("user");

  expect(written).toEqual([]);
});

test("nothing is reported after the end", () => {
  const { reports, written } = terminal();

  reports.resume(chat("a"));
  reports.end("user");
  const count = written.length;
  reports.status(WORKING);
  reports.resume(chat("b"));
  reports.regained();
  reports.end("user");

  expect(written.length).toBe(count);
});

test("ending on a terminal that is already gone doesn't throw", () => {
  const { reports, lose } = terminal();

  reports.status(WORKING);
  reports.resume(chat("a"));
  lose();

  expect(() => reports.end("user")).not.toThrow();
});
