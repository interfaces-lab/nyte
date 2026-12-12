import { describe, expect, it } from "vitest";
import { parseShellAppInfo, parseShellMenuCommand, SHELL_CHANNELS } from "./bridge-contract.ts";

const FORBIDDEN_DATA_PATTERNS = [
  /chat/i,
  /turn/i,
  /workspace/i,
  /file[-_]?content/i,
  /read[-_]?file/i,
  /write[-_]?file/i,
  /git/i,
  /rpc/i,
  /server/i,
  /session/i,
  /terminal/i,
  /stream/i,
];

describe("shell bridge contract", () => {
  it("maps every IPC verb to a unique channel", () => {
    const channels = Object.values(SHELL_CHANNELS);

    expect(new Set(channels).size).toBe(channels.length);
  });

  it("contains zero data or server-RPC IPC channels", () => {
    const allNames = [...Object.keys(SHELL_CHANNELS), ...Object.values(SHELL_CHANNELS)];

    for (const name of allNames) {
      for (const pattern of FORBIDDEN_DATA_PATTERNS) {
        expect(name).not.toMatch(pattern);
      }
    }
  });

  it("parses menu commands and app info safely", () => {
    expect(parseShellMenuCommand("about")).toBe("about");
    expect(parseShellMenuCommand("unknown")).toBeUndefined();

    const info = parseShellAppInfo({
      name: "Nyte",
      version: "1.0.0",
      os: "macOS 25.0.0",
      arch: "arm64",
      electron: "45.6.1",
      chrome: "136.0.0.0",
    });
    expect(info?.name).toBe("Nyte");
    expect(parseShellAppInfo({ name: "Nyte" })).toBeUndefined();
  });
});
