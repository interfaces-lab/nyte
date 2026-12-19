import { expect, test } from "bun:test";
import { createProgramReports } from "../../src/lib/program-reports.ts";

function reported(how: "user" | "other"): readonly string[] {
  const written: string[] = [];
  const reports = createProgramReports({
    write: (bytes) => {
      written.push(bytes);
    },
    token: "secret",
    pid: 42,
    windows: false,
    now: () => 1_700_000_000_000,
  });

  reports.status({ state: "working", msg: "Working", title: "A chat", server: null });
  reports.resume({ kind: "command", argv: ["nyte", "--chat", "chat_1"], cwd: "/work" });
  written.length = 0;
  reports.end(how);

  return written;
}

test("a quit the user chose clears the resume record", () => {
  expect(
    reported("user").some((bytes) => bytes.includes("]7577;") && bytes.includes("clear=1")),
  ).toBe(true);
});

test("a signal or a lost terminal leaves the resume record for the terminal to offer", () => {
  expect(reported("other").some((bytes) => bytes.includes("]7577;"))).toBe(false);
});

test("either way the status record is cleared", () => {
  for (const how of ["user", "other"] as const) {
    expect(reported(how).some((bytes) => bytes.includes("]7501;state=clear"))).toBe(true);
  }
});
