// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { McpServersPage, useMcpServers } from "./mcp-servers.tsx";
import {
  button,
  click,
  fakeConnection,
  field,
  findRow,
  github,
  postgres,
  render,
  sentry,
  type,
  unmountAll,
} from "./list-page-kit.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

function Page({ connection }: { readonly connection: Connection }): ReactElement {
  return <McpServersPage connection={connection} mcp={useMcpServers(connection)} />;
}

function dialog(): ParentNode {
  return document.querySelector('[role="dialog"]') ?? document;
}

describe("McpServersPage", () => {
  test("each server row shows how it runs, and only problems get words", async () => {
    const fake = fakeConnection({ servers: [github, postgres, sentry] });
    await render(<Page connection={fake.connection} />);

    expect(findRow("github").textContent).toContain("https://api.githubcopilot.com/mcp/");
    expect(findRow("github").textContent).toContain("38 tools");
    expect(findRow("sentry").textContent).toContain("npx -y @sentry/mcp-server");
    expect(findRow("sentry").textContent).toContain("Off");
    expect(findRow("postgres").textContent).toContain("Couldn’t start: spawn postgres-mcp ENOENT");

    await click(button("Reconnect postgres", findRow("postgres")));

    expect(fake.sent).toContainEqual({ method: "mcp.reconnect", params: { name: "postgres" } });
  });

  test("search keeps the servers whose name or launch line holds it", async () => {
    const fake = fakeConnection({ servers: [github, postgres, sentry] });
    await render(<Page connection={fake.connection} />);

    const search = document.querySelector<HTMLInputElement>('[aria-label="Search MCP Servers"]');
    if (search === null) throw new Error("No search field");
    await type(search, "SENTRY/MCP");

    expect([...document.querySelectorAll('[role="listitem"]')]).toHaveLength(1);
    expect(findRow("sentry")).toBeDefined();

    await type(search, "linear");
    expect(document.body.textContent).toContain("No MCP servers match “linear”");
  });

  test("Add Server sends the new server to mcp.add, its command split into arguments", async () => {
    const fake = fakeConnection({ servers: [github] });
    await render(<Page connection={fake.connection} />);

    await click(button("Add Server…"));

    await type(field("Name"), "github");
    expect(button("Add Server", dialog()).hasAttribute("data-disabled")).toBe(true);

    await type(field("Name"), "sentry");
    await type(field("Command"), "npx -y @sentry/mcp-server");
    await click(button("Add Variable"));
    await type(
      document.querySelector<HTMLInputElement>('[aria-label="Variable 1 name"]')!,
      "TOKEN",
    );
    await type(document.querySelector<HTMLInputElement>('[aria-label="Variable 1 value"]')!, "t");
    await click(button("Add Server", dialog()));

    expect(fake.sent).toEqual([
      {
        method: "mcp.add",
        params: {
          name: "sentry",
          command: "npx",
          args: ["-y", "@sentry/mcp-server"],
          env: { TOKEN: "t" },
        },
      },
    ]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test("Edit opens the same dialog filled in, and Save replaces the server through mcp.add", async () => {
    const fake = fakeConnection({ servers: [github, postgres] });
    await render(<Page connection={fake.connection} />);

    await click(button("Edit… postgres", findRow("postgres")));

    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Edit postgres");
    expect(field("Command").value).toBe("postgres-mcp --dsn postgresql://localhost/nyte");

    await type(field("Command"), "uvx postgres-mcp --dsn postgresql://localhost/nyte");
    await click(button("Save"));

    expect(fake.sent).toEqual([
      {
        method: "mcp.add",
        params: {
          name: "postgres",
          command: "uvx",
          args: ["postgres-mcp", "--dsn", "postgresql://localhost/nyte"],
          env: { PGUSER: "nyte" },
        },
      },
    ]);
  });

  test("Remove asks first, then removes the server through mcp.remove", async () => {
    const fake = fakeConnection({ servers: [github] });
    await render(<Page connection={fake.connection} />);

    await click(button("Edit… github", findRow("github")));
    await click(button("Remove…"));

    expect(document.body.textContent).toContain("Remove github?");
    expect(fake.sent).toEqual([]);

    await click(button("Remove"));

    expect(fake.sent).toEqual([{ method: "mcp.remove", params: { name: "github" } }]);
  });
});
