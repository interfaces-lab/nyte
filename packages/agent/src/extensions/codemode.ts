import { join } from "node:path";
import {
  CodemodeSandbox,
  CodemodeSourceError,
  loadQuickJSWasm,
  parseCodemodeSource,
} from "@earendil-works/pi-codemode";
import type {
  CodemodeResult,
  CodemodeSandboxOptions,
  CodemodeTool,
} from "@earendil-works/pi-codemode";
import { DISCOVERY_GLOBALS, discover } from "@earendil-works/pi-codemode/discovery";
import type { DiscoveryCatalog, DiscoveryNamespace } from "@earendil-works/pi-codemode/discovery";
import type { Extension, ExtensionsImage, ExtensionsTool, Server } from "@nyte-ai/sdk/server";
import { answerImages } from "./images.ts";

declare const NYTE_CODEMODE_BESIDE: boolean | undefined;

export type Namespaces = Map<string, { readonly title: string; readonly instructions?: string }>;

const TOOL = "codemode";
const TIMEOUT_MS = 5 * 60_000;
const MAX_TIMEOUT_MS = 30 * 60_000;
const HEAP_BYTES = 256 << 20;
const OUTPUT_BYTES = 64 << 10;

const DESCRIPTION = `Run JavaScript in a sandbox: code is the raw body of an async function. Scripts reach the tools of codemode MCP servers, named mcp__<server>__<tool>, and the tools you are offered, to chain calls or cut down large output; a single call to a tool you are offered needs no script. There is no Node, filesystem, network or timers.
- \`await tools.<name>(args)\` runs a tool with an object of arguments. It resolves to the tool's text, parsed when it is a JSON object or array, and rejects with an Error carrying the text when the tool fails.
- Before a tool's first use, \`return await api(...)\` shows it: a server by name (its tools' signatures, or their names when it has many), tools by name (their whole documentation), or \`{ query: "what you want to do", namespace? }\` to search. Ask for everything you need in one call.
- Only what you \`return\`, \`text()\` or \`console.log()\` comes back, its last 64 KB, so filter inside the script. Images the tools return, and those passed to \`image()\`, come back as images.
- An optional first line \`// @options: {"timeout_ms": 60000}\` sets the deadline: 5 minutes by default, 30 at most.
Calls a failed script made are not undone; its error names them.`;

function sandboxFiles(): Pick<CodemodeSandboxOptions, "workerUrl" | "wasm"> {
  if (typeof NYTE_CODEMODE_BESIDE !== "boolean") return {};

  return {
    workerUrl: join(__dirname, "codemode-worker.cjs"),
    wasm: loadQuickJSWasm(join(__dirname, "quickjs.wasm")),
  };
}

function discoveryCatalog(
  tools: readonly ExtensionsTool[],
  namespaces: Namespaces,
): DiscoveryCatalog {
  const named = new Map<string, DiscoveryNamespace>();

  for (const tool of tools) {
    const name = tool.extension;

    if (name === undefined || named.has(name)) continue;
    const known = namespaces.get(name);
    const server = name.startsWith("mcp__") ? name.slice(5) : undefined;

    named.set(name, {
      name,
      ...(server === undefined ? {} : { aliases: [server] }),
      ...(known === undefined
        ? {}
        : {
            description: `The tools of the MCP server ${known.title}.`,
            ...(known.instructions === undefined ? {} : { instructions: known.instructions }),
          }),
    });
  }

  return {
    namespaces: [...named.values()],
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.input,
      ...(tool.extension === undefined ? {} : { namespace: tool.extension }),
    })),
  };
}

function resolved(output: string): unknown {
  const text = output.trim();

  if (!text.startsWith("{") && !text.startsWith("[")) return output;

  try {
    return JSON.parse(text);
  } catch {
    return output;
  }
}

function spoken(result: CodemodeResult): string {
  const lines = result.output.flatMap((item) => (item.type === "text" ? [item.text] : []));

  if (result.ok) {
    if (result.value !== undefined) {
      lines.push(
        typeof result.value === "string" ? result.value : JSON.stringify(result.value, null, 2),
      );
    }
  } else {
    lines.push(result.error.stack ?? `${result.error.name ?? "Error"}: ${result.error.message}`);

    if (result.calls.length > 0) {
      lines.push(
        `Tool calls made before the failure (not undone): ${result.calls.map((call) => `${call.name} (${call.status})`).join(", ")}.`,
      );
    }
  }

  const text = lines.join("\n");
  const bytes = Buffer.from(text);

  if (bytes.length <= OUTPUT_BYTES) return text;
  const kept = bytes
    .subarray(bytes.length - OUTPUT_BYTES)
    .toString()
    .replace(/^\uFFFD+/u, "");

  return `[The first ${String(bytes.length - Buffer.byteLength(kept))} bytes were cut.]\n${kept}`;
}

async function runScript(
  server: Server,
  call: { readonly run: string; readonly call: string; readonly code: string },
  namespaces: Namespaces,
  signal: AbortSignal,
): Promise<{
  readonly output: string;
  readonly outcome: "ok" | "error" | "stopped";
  readonly images?: ExtensionsImage[];
}> {
  let source;

  try {
    source = parseCodemodeSource(call.code);
  } catch (error) {
    if (error instanceof CodemodeSourceError) return { output: error.message, outcome: "error" };
    throw error;
  }

  const { tools: listed } = await server.call("tools.list", { run: call.run }, { signal });
  const callable = listed.filter((tool) => tool.name !== TOOL);
  const catalog = discoveryCatalog(callable, namespaces);

  const tools: CodemodeTool[] = callable.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.input,
    async execute(args, context) {
      const input = args ?? {};

      if (typeof input !== "object" || Array.isArray(input)) {
        throw new TypeError(`tools.${tool.name} takes an object of arguments.`);
      }

      const nested = await server.call(
        "tools.nest",
        {
          run: call.run,
          parent: call.call,
          name: tool.name,
          input: Object.fromEntries(Object.entries(input)),
        },
        { signal: context.signal },
      );

      switch (nested.outcome) {
        case "ok":
          return resolved(nested.output);
        case "error":
          throw new Error(nested.output);
        case "stopped":
          throw new Error(nested.output || `${tool.name} was stopped.`);
        case "unknown":
          throw new Error(nested.output || `Whether ${tool.name} took effect is unknown.`);
      }
    },
  }));

  const sandbox = new CodemodeSandbox({
    tools,
    globals: DISCOVERY_GLOBALS.map((name) => ({
      name,
      spread: true,
      execute: (args) => discover(catalog, name, Array.isArray(args) ? args : [args]),
    })),
    timeoutMs: Math.min(Math.max(source.options.timeoutMs ?? TIMEOUT_MS, 1), MAX_TIMEOUT_MS),
    memoryLimitBytes: HEAP_BYTES,
    ...sandboxFiles(),
  });

  try {
    const result = await sandbox.execute(source.code, { signal });
    const outcome = result.ok ? "ok" : result.error.kind === "aborted" ? "stopped" : "error";
    const { images, notes } = answerImages(
      result.output.flatMap((item) => (item.type === "image" ? [{ data: item.data }] : [])),
    );
    const output = [spoken(result), ...notes].filter((line) => line !== "").join("\n");

    return images.length === 0 ? { output, outcome } : { output, outcome, images };
  } finally {
    await sandbox.close();
  }
}

export function codemodeExtension(namespaces: Namespaces): Extension {
  return {
    manifest: {
      name: TOOL,
      title: "Codemode",
      description: "Lets agents run scripts that call tools.",
      tools: [
        {
          name: TOOL,
          title: "Script",
          kind: "script",
          description: DESCRIPTION,
          input: {
            type: "object",
            required: ["code"],
            additionalProperties: false,
            properties: {
              code: {
                type: "string",
                description: "Raw JavaScript: the body of an async function.",
              },
            },
          },
        },
      ],
    },
    async tool(call, { server, signal }) {
      const code = call.input["code"];

      if (typeof code !== "string") return { output: "code must be a string.", outcome: "error" };

      return runScript(server, { run: call.run, call: call.call, code }, namespaces, signal);
    },
  };
}
