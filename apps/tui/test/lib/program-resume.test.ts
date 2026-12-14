import { expect, test } from "bun:test";
import { parseFlags } from "../../src/flags.ts";
import { resumeCommand } from "../../src/lib/program-resume.ts";

const CHAT = "chat_0199c0de-7a11-7c3e-9f3a-5d1b2c3d4e5f";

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
