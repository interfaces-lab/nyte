import { expect, test } from "bun:test";
import { parseFlags } from "../../src/flags.ts";
import { encodeResume, resumeCommand } from "../../src/lib/program-resume.ts";

const CHAT = "chat_0199c0de-7a11-7c3e-9f3a-5d1b2c3d4e5f";

function sequence(body: string, mac: string): string {
  return `\u001B]7577;${body}:mac=${mac}\u001B\\`;
}

test("reports match the examples at superlogical.com/rex/docs/build/program-resume byte for byte", () => {
  const stamp = {
    pid: 74_877,
    time: 1_795_543_200,
    token: "dummy-token-replace-me",
    windows: false,
  };

  expect(
    encodeResume(
      {
        kind: "command",
        argv: ["nvim", "-S", "/home/user/.local/state/nvim/sessions/8f2c1d.vim"],
        cwd: null,
      },
      stamp,
    ),
  ).toBe(
    sequence(
      "pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt",
      "9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b",
    ),
  );
  expect(encodeResume({ kind: "clear" }, stamp)).toBe(
    sequence(
      "pid=74877:time=1795543200:clear=1",
      "c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93",
    ),
  );
  expect(
    encodeResume({ kind: "command", argv: ["lazygit"], cwd: "/home/user/src/project" }, stamp),
  ).toBe(
    sequence(
      "pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==",
      "35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1",
    ),
  );
});

test("a command the protocol can't carry is not reported", () => {
  const stamp = { pid: 1, time: 1_795_543_200, token: "t".repeat(22), windows: false };

  for (const argv of [
    [],
    ["./run.sh"],
    ["-x"],
    ["nyte", "a\nb"],
    Array.from({ length: 65 }, () => "a"),
  ]) {
    expect(encodeResume({ kind: "command", argv, cwd: null }, stamp)).toBeNull();
  }
  expect(encodeResume({ kind: "command", argv: ["nyte"], cwd: "project" }, stamp)).toBeNull();
  expect(
    encodeResume(
      { kind: "command", argv: [String.raw`C:\nyte\nyte.exe`], cwd: String.raw`C:\work` },
      { ...stamp, windows: true },
    ),
  ).not.toBeNull();
});

test("a chat resumes by its ID, in the folder the app was started in", () => {
  expect(resumeCommand({ cwd: "/work", home: null, host: null, hostUrl: null }, CHAT)).toEqual({
    kind: "command",
    argv: ["nyte", "--chat", CHAT],
    cwd: "/work",
  });
});

test("the command line reads back as the chat and server it names", () => {
  for (const relaunch of [
    { cwd: "/work", home: "/srv/nyte", host: null, hostUrl: null },
    { cwd: "/work", home: null, host: null, hostUrl: "https://mini.tail.ts.net" },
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

test("a server this Mac paired with resumes by its name, which outlives its address", () => {
  const report = resumeCommand(
    { cwd: "/work", home: null, host: "studio", hostUrl: "https://studio.tail.ts.net" },
    CHAT,
  );

  if (report.kind !== "command") throw new Error("Expected a command");

  expect(report.argv).toEqual(["nyte", "--chat", CHAT, "--host", "studio"]);
  expect(parseFlags(report.argv.slice(1)).host).toBe("studio");
});
