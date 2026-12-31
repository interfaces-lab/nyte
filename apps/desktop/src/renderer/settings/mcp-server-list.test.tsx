import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPView, ModelsStep } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { beginMcpLogin, runLogin } from "../account/login-attempts.ts";
import { McpServerList, mcpNeedsAttention } from "./mcp-server-list.tsx";

const linear: ExtensionsMCPView = {
  name: "linear",
  url: "https://mcp.linear.app/mcp",
  state: "needs_sign_in",
  tools: [],
};

const paper: ExtensionsMCPView = {
  name: "paper",
  url: "http://127.0.0.1:29979/mcp",
  state: "connected",
  tools: ["mcp__paper__get_page"],
};

const opened: string[] = [];

beforeEach(() => {
  vi.stubGlobal("window", {
    location: { hostname: "127.0.0.1" },
    nyteShell: {
      platform: "darwin",
      openExternal: (url: string) => {
        opened.push(url);
        return Promise.resolve();
      },
    },
  });
});

afterEach(() => {
  opened.length = 0;
  vi.unstubAllGlobals();
});

interface Sent {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function mcpLoginConnection(steps: readonly ModelsStep[]): {
  readonly sent: Sent[];
  readonly connection: Connection;
} {
  const sent: Sent[] = [];
  const stub = {
    async *watch(method: string, params: Record<string, unknown>) {
      sent.push({ method, params });
      yield* steps;
    },
    call: (method: string, params: Record<string, unknown>) => {
      sent.push({ method, params });
      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls an MCP sign-in makes.
  return { sent, connection: stub as unknown as Connection };
}

test("a server that needs sign-in offers Sign In; a connected one shows its tools instead", () => {
  const { connection } = mcpLoginConnection([]);
  const page = renderToStaticMarkup(
    <McpServerList
      connection={connection}
      servers={[linear, paper]}
      term=""
      onEdit={() => undefined}
    />,
  );
  const [linearRow = "", paperRow = ""] = page.split("paper");

  expect(linearRow).toContain("Sign In");
  expect(linearRow).toContain("https://mcp.linear.app/mcp");
  expect(linearRow).not.toContain("tool");
  expect(paperRow).toContain("1 tool");
  expect(paperRow).not.toContain("Sign In");
  expect(mcpNeedsAttention(linear)).toBe(true);
  expect(mcpNeedsAttention(paper)).toBe(false);
});

test("Sign In follows mcp.login under one ID, opens the page, and ends connected", async () => {
  const { sent, connection } = mcpLoginConnection([
    { type: "open", url: "https://auth.linear.app/authorize?state=s" },
    {
      type: "paste",
      message: "If the browser can't reach this machine, paste the URL it ended on",
    },
    { type: "done" },
  ]);

  await expect(
    runLogin("mcp:linear", { kind: "browser" }, () => beginMcpLogin(connection, "linear")),
  ).resolves.toEqual({ kind: "connected" });

  expect(opened).toEqual(["https://auth.linear.app/authorize?state=s"]);
  expect(sent).toEqual([
    {
      method: "mcp.login",
      params: { id: expect.stringMatching(/^login_/u), name: "linear", browser: "host" },
    },
  ]);

  const login = beginMcpLogin(connection, "linear");

  await login.answer("http://127.0.0.1:5000/callback?code=c&state=s");
  await login.cancel();
  const [, answered, canceled] = sent;

  expect(answered).toMatchObject({
    method: "mcp.answer",
    params: { value: expect.stringContaining("code=c") },
  });
  expect(canceled?.method).toBe("mcp.cancel");
  expect(canceled?.params["id"]).toBe(answered?.params["id"]);
});

test("a failed MCP sign-in rejects with why", async () => {
  const { connection } = mcpLoginConnection([
    { type: "failed", message: "Sign-in to linear failed: invalid_grant" },
  ]);

  await expect(
    runLogin("mcp:linear", { kind: "browser" }, () => beginMcpLogin(connection, "linear")),
  ).rejects.toThrow("invalid_grant");
});
