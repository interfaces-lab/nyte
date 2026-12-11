import { describe, expect, it } from "vitest";
import {
  OS_VERB_NAMES,
  parseShellAppInfo,
  parseShellMenuCommand,
  SHELL_CHANNELS,
} from "./bridge-contract.ts";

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
  it("exposes the exact 31 OS verb entries", () => {
    expect(OS_VERB_NAMES).toHaveLength(31);
    expect(new Set(OS_VERB_NAMES).size).toBe(31);
  });

  it("maps every IPC verb to a unique nyte-shell:* channel", () => {
    const channelKeys = Object.keys(SHELL_CHANNELS);
    const channelValues = Object.values(SHELL_CHANNELS);

    expect(channelKeys).toHaveLength(OS_VERB_NAMES.length - 1);
    expect(new Set(channelValues).size).toBe(channelValues.length);

    for (const verb of OS_VERB_NAMES) {
      if (verb === "platform") continue;
      expect(channelKeys).toContain(verb);
    }

    for (const channel of channelValues) {
      expect(channel.startsWith("nyte-shell:")).toBe(true);
    }
  });

  it("contains zero data or server-RPC IPC channels", () => {
    const allNames = [...OS_VERB_NAMES, ...Object.values(SHELL_CHANNELS)];

    for (const name of allNames) {
      for (const pattern of FORBIDDEN_DATA_PATTERNS) {
        expect(name).not.toMatch(pattern);
      }
    }
  });

  it("parses menu commands and app info safely", () => {
    expect(parseShellMenuCommand("about")).toBe("about");
    expect(parseShellMenuCommand("new-tab")).toBe("new-tab");
    expect(parseShellMenuCommand("close-tab")).toBe("close-tab");
    expect(parseShellMenuCommand("reopen-tab")).toBe("reopen-tab");
    expect(parseShellMenuCommand("search")).toBe("search");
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
