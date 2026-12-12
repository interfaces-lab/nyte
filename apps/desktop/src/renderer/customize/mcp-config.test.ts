import type { ExtensionsMCPView } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { mcpLaunchLine, mcpServerConfig } from "./mcp-config.ts";

const paper: ExtensionsMCPView = {
  name: "paper",
  command: "npx",
  args: ["-y", "@paper/mcp"],
  env: { TOKEN: "x" },
  state: "failed",
  error: "spawn npx ENOENT",
  tools: ["get_page"],
};

test("turning a server on or off sends its config back without how it is doing", () => {
  expect(mcpServerConfig(paper)).toEqual({
    name: "paper",
    command: "npx",
    args: ["-y", "@paper/mcp"],
    env: { TOKEN: "x" },
  });
});

test("a server's launch line is its URL, or its command and arguments", () => {
  expect(mcpLaunchLine(paper)).toBe("npx -y @paper/mcp");
  expect(
    mcpLaunchLine({ name: "linear", url: "https://mcp.linear.app/mcp", state: "off", tools: [] }),
  ).toBe("https://mcp.linear.app/mcp");
});
