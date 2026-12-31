import type {
  ExtensionsMCPExposure,
  ExtensionsMCPServer,
  ExtensionsMCPView,
} from "@nyte-ai/sdk/server";

export function mcpServerConfig(view: ExtensionsMCPView): ExtensionsMCPServer {
  const { state: _state, error: _error, tools: _tools, ...config } = view;

  return config;
}

const PLAIN = /^[\w@%+=:,./-]+$/u;

function quoteArgument(argument: string): string {
  if (argument !== "" && PLAIN.test(argument)) return argument;

  return `'${argument.replaceAll("'", `'\\''`)}'`;
}

export function joinCommandLine(command: string, args: readonly string[]): string {
  return [command, ...args]
    .filter((part, index) => index > 0 || part !== "")
    .map(quoteArgument)
    .join(" ");
}

export function splitCommandLine(line: string): string[] {
  const words: string[] = [];
  let word = "";
  let started = false;
  let quote: "'" | '"' | undefined;

  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);

    if (quote === "'") {
      if (char === "'") quote = undefined;
      else word += char;
    } else if (quote === '"') {
      const next = line.charAt(index + 1);

      if (char === '"') quote = undefined;
      else if (char === "\\" && '"\\$`'.includes(next) && next !== "") {
        word += next;
        index += 1;
      } else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === "\\" && index + 1 < line.length) {
      word += line.charAt(index + 1);
      started = true;
      index += 1;
    } else if (/\s/u.test(char)) {
      if (started) words.push(word);
      word = "";
      started = false;
    } else {
      word += char;
      started = true;
    }
  }

  if (started) words.push(word);

  return words;
}

export function mcpLaunchLine(view: ExtensionsMCPServer): string {
  if (view.url !== undefined) return view.url;

  return joinCommandLine(view.command ?? "", view.args ?? []);
}

export type McpTransport = "command" | "url";

export interface McpVariable {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

export function mcpVariable(key = "", value = ""): McpVariable {
  return { id: crypto.randomUUID(), key, value };
}

export interface McpForm {
  readonly name: string;
  readonly transport: McpTransport;
  readonly commandLine: string;
  readonly env: readonly McpVariable[];
  readonly url: string;
  readonly headers: readonly McpVariable[];
  readonly exposure: ExtensionsMCPExposure;
}

export const EMPTY_MCP_FORM: McpForm = {
  name: "",
  transport: "command",
  commandLine: "",
  env: [],
  url: "",
  headers: [],
  exposure: "codemode",
};

function variables(record: Readonly<Record<string, string>> | undefined): McpVariable[] {
  return Object.entries(record ?? {}).map(([key, value]) => mcpVariable(key, value));
}

function record(rows: readonly McpVariable[]): Record<string, string> | undefined {
  const kept = rows.filter((row) => row.key.trim() !== "");

  if (kept.length === 0) return undefined;

  return Object.fromEntries(kept.map((row) => [row.key.trim(), row.value]));
}

export function mcpForm(server: ExtensionsMCPServer): McpForm {
  return {
    name: server.name,
    transport: server.url === undefined ? "command" : "url",
    commandLine: joinCommandLine(server.command ?? "", server.args ?? []),
    env: variables(server.env),
    url: server.url ?? "",
    headers: variables(server.headers),
    exposure: server.exposure ?? "codemode",
  };
}

const MCP_NAME = /^[a-z][a-z0-9_]{0,34}$/u;

export function mcpNameProblem(name: string): string | undefined {
  if (name === "") return "Give the server a name.";
  if (name.length > 35) return "Keep the name to 35 characters.";

  return MCP_NAME.test(name)
    ? undefined
    : "Start with a lowercase letter, then use lowercase letters, digits and underscores, like my_server.";
}

export function mcpFormProblem(
  form: McpForm,
  taken: readonly string[],
  editing: boolean,
): string | undefined {
  const name = form.name.trim();

  const naming = editing ? undefined : mcpNameProblem(name);

  if (naming !== undefined) return naming;

  if (!editing && taken.includes(name)) return `There's already a server named ${name}.`;

  if (form.transport === "command") {
    return splitCommandLine(form.commandLine).length === 0
      ? "Give the command that starts the server."
      : undefined;
  }

  const url = URL.parse(form.url.trim());

  return url === null || (url.protocol !== "https:" && url.protocol !== "http:")
    ? "Give the server's address, starting with https://."
    : undefined;
}

export function mcpFormServer(form: McpForm, editing?: ExtensionsMCPServer): ExtensionsMCPServer {
  const kept = {
    ...(editing?.disabled === undefined ? {} : { disabled: editing.disabled }),
    ...(form.exposure === "codemode" ? {} : { exposure: form.exposure }),
  };

  if (form.transport === "url") {
    const headers = record(form.headers);

    return {
      name: form.name.trim(),
      url: form.url.trim(),
      ...(headers === undefined ? {} : { headers }),
      ...kept,
    };
  }

  const [command = "", ...args] = splitCommandLine(form.commandLine);
  const env = record(form.env);

  return {
    name: form.name.trim(),
    command,
    ...(args.length === 0 ? {} : { args }),
    ...(env === undefined ? {} : { env }),
    ...(editing?.cwd === undefined || editing.url !== undefined ? {} : { cwd: editing.cwd }),
    ...kept,
  };
}
