import type {
  ExtensionsMCPExposure,
  ExtensionsMCPServer,
  ExtensionsMCPView,
} from "@nyte-ai/sdk/server";

/** What `mcp.add` takes back for a server `mcp.watch` showed: its config, without how it is doing. */
export function mcpServerConfig(view: ExtensionsMCPView): ExtensionsMCPServer {
  const { state: _state, error: _error, tools: _tools, ...config } = view;

  return config;
}

const PLAIN = /^[\w@%+=:,./-]+$/u;

function quoteArgument(argument: string): string {
  if (argument !== "" && PLAIN.test(argument)) return argument;

  return `'${argument.replaceAll("'", `'\\''`)}'`;
}

/** A command and its arguments as one line, quoted the way a shell reads them back. */
export function joinCommandLine(command: string, args: readonly string[]): string {
  return [command, ...args]
    .filter((part, index) => index > 0 || part !== "")
    .map(quoteArgument)
    .join(" ");
}

/**
 * The words of a command line as a POSIX shell splits them: spaces separate them, single quotes
 * keep everything, double quotes keep all but a backslash before `"`, `\`, `$` or `` ` ``, and a
 * backslash outside quotes keeps the next character. An unclosed quote runs to the end.
 */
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

/** How a server is started, as one line: its URL, or its command and arguments. */
export function mcpLaunchLine(view: ExtensionsMCPServer): string {
  if (view.url !== undefined) return view.url;

  return joinCommandLine(view.command ?? "", view.args ?? []);
}

export type McpTransport = "command" | "url";

/** A variable or header row of the dialog. `id` names the row while it is edited and is never sent. */
export interface McpVariable {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

/** A new row for the dialog's variables or headers. */
export function mcpVariable(key = "", value = ""): McpVariable {
  return { id: crypto.randomUUID(), key, value };
}

/**
 * What the Add Server and Edit dialog holds. A form keeps both a command and a URL, with the
 * variables of each, so switching Runs As back and forth loses nothing.
 */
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

/** The dialog's fields for a server the list shows. */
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

/** Why the form can't be saved yet, or undefined when it can. `taken` names the servers already added. */
export function mcpFormProblem(
  form: McpForm,
  taken: readonly string[],
  editing: boolean,
): string | undefined {
  const name = form.name.trim();

  if (name === "") return "Give the server a name.";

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

/**
 * The config `mcp.add` takes for the form. Settings the dialog doesn't show, whether it is turned
 * off and the folder it runs in, are kept from the server being edited.
 */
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
