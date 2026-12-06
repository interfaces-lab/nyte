import { spawnSync } from "node:child_process";
import { expect, test } from "bun:test";
import { parseFlags } from "../../src/flags.ts";
import {
  encodeResume,
  resumeCommand,
  sameResume,
  takeResumeToken,
} from "../../src/lib/program-resume.ts";
import type { ResumeReport, ResumeStamp } from "../../src/lib/program-resume.ts";

const SPEC_EXAMPLE: ResumeStamp = {
  pid: 74_877,
  time: 1_795_543_200,
  token: "dummy-token-replace-me",
  windows: false,
};

const command = (argv: readonly string[], cwd: string | null = null): ResumeReport => ({
  kind: "command",
  argv,
  cwd,
});

test("the spec's Neovim report", () => {
  expect(
    encodeResume(
      command(["nvim", "-S", "/home/user/.local/state/nvim/sessions/8f2c1d.vim"]),
      SPEC_EXAMPLE,
    ),
  ).toBe(
    "\u001B]7577;pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt:mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b\u001B\\",
  );
});

test("the spec's clear report", () => {
  expect(encodeResume({ kind: "clear" }, SPEC_EXAMPLE)).toBe(
    "\u001B]7577;pid=74877:time=1795543200:clear=1:mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93\u001B\\",
  );
});

test("the spec's lazygit report, with a working directory", () => {
  expect(encodeResume(command(["lazygit"], "/home/user/src/project"), SPEC_EXAMPLE)).toBe(
    "\u001B]7577;pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==:mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1\u001B\\",
  );
});

test("the spec's wrapper report, from another pid", () => {
  expect(
    encodeResume(command(["resume-wrap", "ssh", "devbox"]), { ...SPEC_EXAMPLE, pid: 90_412 }),
  ).toBe(
    "\u001B]7577;pid=90412:time=1795543200:argv=cmVzdW1lLXdyYXA=,c3No,ZGV2Ym94:mac=e76149d0ba54a83570ffab0583867dacdfa23928ba9d18604f0badea88b62b65\u001B\\",
  );
});

test("the mac is the last key and the token never appears in a report", () => {
  const report = encodeResume(command(["nyte", "--chat", "abc"], "/work"), SPEC_EXAMPLE) ?? "";

  expect(report.endsWith("\u001B\\")).toBe(true);
  expect(report.slice(0, -2)).toMatch(/:mac=[0-9a-f]{64}$/u);
  expect(report).not.toContain(SPEC_EXAMPLE.token);
  expect(report).not.toContain(Buffer.from(SPEC_EXAMPLE.token).toString("base64"));
});

test("an empty argument is sent as an empty element, except first", () => {
  expect(encodeResume(command(["nyte", "", "x"]), SPEC_EXAMPLE)).toContain(":argv=bnl0ZQ==,,eA==:");
  expect(encodeResume(command([""]), SPEC_EXAMPLE)).toBeNull();
});

const UNREPORTABLE: readonly (readonly [string, ResumeReport])[] = [
  ["no command", command([])],
  ["a relative program", command(["./run.sh"])],
  ["a program in a folder", command(["bin/nyte"])],
  ["a program that reads as an option", command(["-nyte"])],
  ["a newline in an argument", command(["nyte", "a\nb"])],
  ["a C1 control in an argument", command(["nyte", "a\u0085b"])],
  ["a lone surrogate in an argument", command(["nyte", "a\uD800b"])],
  ["a relative working directory", command(["nyte"], "project")],
  ["a control character in the working directory", command(["nyte"], "/tmp/a\tb")],
  ["more than 64 arguments", command(Array.from({ length: 65 }, () => "a"))],
  ["a report past 2048 bytes", command(["nyte", "x".repeat(1500)])],
];

test.each(UNREPORTABLE)("%s can't be reported", (_name, report) => {
  expect(encodeResume(report, SPEC_EXAMPLE)).toBeNull();
});

test("a report of exactly 64 arguments within 2048 bytes is sent", () => {
  const report = encodeResume(command(Array.from({ length: 64 }, () => "a")), SPEC_EXAMPLE);

  expect(report).not.toBeNull();
  expect(Buffer.byteLength(report ?? "")).toBeLessThanOrEqual(2048);
});

test("paths follow the system's rules for absolute", () => {
  const windows = { ...SPEC_EXAMPLE, windows: true };

  for (const path of [
    String.raw`C:\Users\me\code`,
    "C:/Users/me/code",
    String.raw`\\server\share\code`,
  ]) {
    expect(encodeResume(command(["nyte"], path), windows)).not.toBeNull();
    expect(encodeResume(command([path]), windows)).not.toBeNull();
  }

  for (const path of [String.raw`\code`, "/code", "C:code", "/C:/Users/me/code"]) {
    expect(encodeResume(command(["nyte"], path), windows)).toBeNull();
  }

  expect(encodeResume(command(["nyte"], String.raw`C:\Users\me\code`), SPEC_EXAMPLE)).toBeNull();
  expect(encodeResume(command(["C:nyte"]), windows)).toBeNull();
});

const CHAT = "chat_0199c0de-7a11-7c3e-9f3a-5d1b2c3d4e5f";

test("a chat resumes by its ID, in the folder the app was started in", () => {
  expect(resumeCommand({ cwd: "/work", home: null, hostUrl: null }, CHAT)).toEqual({
    kind: "command",
    argv: ["nyte", "--chat", CHAT],
    cwd: "/work",
  });
});

test("the command names the server it reaches, since it runs in a fresh environment", () => {
  expect(resumeCommand({ cwd: "/work", home: "/srv/nyte", hostUrl: null }, CHAT)).toEqual({
    kind: "command",
    argv: ["nyte", "--chat", CHAT, "--home", "/srv/nyte"],
    cwd: "/work",
  });

  expect(
    resumeCommand({ cwd: "/work", home: null, hostUrl: "https://mini.tail.ts.net" }, CHAT),
  ).toEqual({
    kind: "command",
    argv: ["nyte", "--chat", CHAT, "--host-url", "https://mini.tail.ts.net"],
    cwd: "/work",
  });
});

test("with no chat yet, the app resumes on a new one", () => {
  expect(resumeCommand({ cwd: "/work", home: null, hostUrl: null }, null)).toEqual({
    kind: "command",
    argv: ["nyte"],
    cwd: "/work",
  });
});

test("the command line reads back as the chat and server it names", () => {
  for (const relaunch of [
    { cwd: "/work", home: "/srv/nyte", hostUrl: null },
    { cwd: "/work", home: null, hostUrl: "https://mini.tail.ts.net" },
  ]) {
    const report = resumeCommand(relaunch, CHAT);

    if (report.kind !== "command") throw new Error("Expected a command");
    const flags = parseFlags(report.argv.slice(1));

    expect(flags.target).toEqual({ kind: "chat", id: CHAT });
    expect(flags.home ?? null).toBe(relaunch.home);
    expect(flags.hostUrl ?? null).toBe(relaunch.hostUrl);
    expect(flags.print).toBe(false);
  }
});

test("reports compare by command and folder", () => {
  const a = command(["nyte", "--chat", "a"], "/work");

  expect(sameResume(a, command(["nyte", "--chat", "a"], "/work"))).toBe(true);
  expect(sameResume(a, command(["nyte", "--chat", "b"], "/work"))).toBe(false);
  expect(sameResume(a, command(["nyte", "--chat", "a"], "/other"))).toBe(false);
  expect(sameResume(a, command(["nyte"], "/work"))).toBe(false);
  expect(sameResume(a, { kind: "clear" })).toBe(false);
  expect(sameResume({ kind: "clear" }, { kind: "clear" })).toBe(true);
  expect(sameResume(null, a)).toBe(false);
});

test("taking the token removes it from the environment", () => {
  const env: Record<string, string | undefined> = { OSC7577_TOKEN: "t0ken", PATH: "/bin" };

  expect(takeResumeToken(env)).toBe("t0ken");
  expect(env).toEqual({ PATH: "/bin" });
  expect(takeResumeToken(env)).toBeNull();
  expect(takeResumeToken({ OSC7577_TOKEN: "" })).toBeNull();
});

test("a child started after the token is taken doesn't inherit it", () => {
  const before = process.env["OSC7577_TOKEN"];
  process.env["OSC7577_TOKEN"] = "dummy-token-replace-me";

  try {
    const read = ["-c", 'printf %s "${OSC7577_TOKEN-unset}"'];

    expect(spawnSync("/bin/sh", read, { encoding: "utf8" }).stdout).toBe("dummy-token-replace-me");
    expect(takeResumeToken(process.env)).toBe("dummy-token-replace-me");
    expect(spawnSync("/bin/sh", read, { encoding: "utf8" }).stdout).toBe("unset");
    expect(Bun.spawnSync(["/bin/sh", ...read]).stdout.toString()).toBe("unset");
  } finally {
    if (before !== undefined) process.env["OSC7577_TOKEN"] = before;
  }
});
