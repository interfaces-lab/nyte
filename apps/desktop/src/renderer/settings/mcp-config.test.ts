import type { ExtensionsMCPView } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import {
  EMPTY_MCP_FORM,
  joinCommandLine,
  mcpForm,
  mcpFormProblem,
  mcpFormServer,
  mcpLaunchLine,
  mcpServerConfig,
  mcpVariable,
  splitCommandLine,
} from "./mcp-config.ts";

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
  expect(mcpLaunchLine({ name: "linear", url: "https://mcp.linear.app/mcp" })).toBe(
    "https://mcp.linear.app/mcp",
  );
});

test("a command line splits as a shell reads it and joins back to the same words", () => {
  const words = ["uvx", "postgres-mcp", "--dsn", "postgresql://localhost/my db", "it's", ""];

  expect(
    splitCommandLine(`uvx  postgres-mcp --dsn "postgresql://localhost/my db" it\\'s ''`),
  ).toEqual(words);
  expect(splitCommandLine(joinCommandLine(words[0] ?? "", words.slice(1)))).toEqual(words);
  expect(splitCommandLine(`say "a \\"quoted\\" word" 'no \\escape'`)).toEqual([
    "say",
    'a "quoted" word',
    String.raw`no \escape`,
  ]);
  expect(splitCommandLine("   ")).toEqual([]);
});

test("editing a command server keeps what the dialog doesn't show and drops emptied variables", () => {
  const postgres = {
    name: "postgres",
    command: "postgres-mcp",
    args: ["--dsn", "postgresql://localhost/nyte"],
    env: { PGUSER: "nyte" },
    cwd: "/srv",
    disabled: true,
  };
  const form = mcpForm(postgres);

  expect(form.commandLine).toBe("postgres-mcp --dsn postgresql://localhost/nyte");
  expect(
    mcpFormServer(
      {
        ...form,
        commandLine: "uvx postgres-mcp --dsn postgresql://localhost/nyte",
        env: [...form.env, mcpVariable(" ", "dropped")],
      },
      postgres,
    ),
  ).toEqual({
    name: "postgres",
    command: "uvx",
    args: ["postgres-mcp", "--dsn", "postgresql://localhost/nyte"],
    env: { PGUSER: "nyte" },
    cwd: "/srv",
    disabled: true,
  });
});

test("a URL server sends its address, headers and exposure, and no command", () => {
  expect(
    mcpFormServer({
      ...EMPTY_MCP_FORM,
      name: " linear ",
      transport: "url",
      commandLine: "left over",
      url: " https://mcp.linear.app/mcp ",
      headers: [mcpVariable("Authorization", "Bearer t")],
      exposure: "direct",
    }),
  ).toEqual({
    name: "linear",
    url: "https://mcp.linear.app/mcp",
    headers: { Authorization: "Bearer t" },
    exposure: "direct",
  });
});

test("the form says what is missing, and a new server can't take a name already added", () => {
  const command = { ...EMPTY_MCP_FORM, name: "sentry", commandLine: "npx -y @sentry/mcp-server" };

  expect(mcpFormProblem({ ...command, name: "" }, [], false)).toBe("Give the server a name.");
  expect(mcpFormProblem(command, ["sentry"], false)).toBe("There's already a server named sentry.");
  expect(mcpFormProblem(command, ["sentry"], true)).toBeUndefined();
  for (const name of ["Linear", "my-server", "1password"]) {
    expect(mcpFormProblem({ ...command, name }, [], false)).toContain("like my_server");
  }
  expect(mcpFormProblem({ ...command, name: "a".repeat(36) }, [], false)).toBe(
    "Keep the name to 35 characters.",
  );
  expect(mcpFormProblem({ ...command, commandLine: " " }, [], false)).toBe(
    "Give the command that starts the server.",
  );
  expect(mcpFormProblem({ ...command, transport: "url", url: "mcp.linear.app" }, [], false)).toBe(
    "Give the server's address, starting with https://.",
  );
  expect(
    mcpFormProblem({ ...command, transport: "url", url: "https://mcp.linear.app/mcp" }, [], false),
  ).toBeUndefined();
});
