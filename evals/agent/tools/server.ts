import { readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { readBehaviour, runsAtOnce } from "../lib/behaviour.ts";
import { MAIN_AGENT } from "../lib/setup.ts";
import type { AgentSetup } from "../lib/setup.ts";
import { append } from "../lib/trace.ts";
import { fileTools } from "./files.ts";
import { ownerTools } from "./owner.ts";
import { failed, ok, textField } from "./result.ts";
import type { Tool, ToolResult } from "./result.ts";
import { findMisfit } from "./schema.ts";
import type { Schema } from "./schema.ts";
import { shellTools } from "./shell.ts";
import { subagentTools } from "./subagents.ts";
import { threadTools } from "./threads.ts";
import { webTools } from "./web.ts";

interface Definition {
  readonly name: string;
  readonly description: string;
  readonly input_schema: Schema;
}

interface Request {
  readonly id?: number | string;
  readonly method: string;
  readonly params?: {
    readonly protocolVersion?: string;
    readonly name?: string;
    readonly _meta?: Readonly<Record<string, unknown>>;
    readonly arguments?: Readonly<Record<string, unknown>>;
  };
}

const DELEGATION: ReadonlySet<string> = new Set([
  "delegate",
  "send",
  "await",
  "read_agent",
  "stop",
]);
const UNKNOWN_METHOD = -32_601;

const setup: AgentSetup = JSON.parse(readFileSync(process.env["NYTE_SETUP"] ?? "", "utf8"));
const trace = process.env["NYTE_TRACE"] ?? setup.trace;
const listed: Definition[] = JSON.parse(readFileSync(path.join(setup.env, "tools.json"), "utf8"));
const behaviour = readBehaviour(setup.env);
const definitions = listed.filter(
  ({ name }) => setup.agent === MAIN_AGENT || !DELEGATION.has(name),
);

const files = fileTools(setup, behaviour.edit_whole_file);
const shell = shellTools(setup);
const web = webTools(setup);
const owner = ownerTools(setup);
const threads = threadTools(setup);
const subagents = subagentTools(setup, shell.awaitJob, behaviour);

const tools: Readonly<Record<string, Tool>> = {
  Read: files.read,
  list: files.list,
  Edit: files.edit,
  shell: shell.shell,
  job: shell.job,
  web_fetch: web.fetch,
  web_search: web.search,
  question: owner.question,
  request_secret: owner.requestSecret,
  thread_start: threads.start,
  thread_list: threads.list,
  delegate: subagents.delegate,
  send: subagents.send,
  await: subagents.await,
  read_agent: subagents.readAgent,
  stop: subagents.stop,
  browser: () => failed("No browser in this environment."),
  canvas_render: () => ok("Rendered."),
  codemode: () => failed("codemode is unavailable in this environment."),
};

const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  const request: Request = JSON.parse(line);
  if (request.id !== undefined) void answer(request);
});
input.once("close", () => void end());
process.once("SIGTERM", () => void end());

async function answer({ id, method, params = {} }: Request): Promise<void> {
  const respond = (body: object): void => {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...body })}\n`);
  };
  switch (method) {
    case "initialize":
      return respond({
        result: {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "nyte", version: "1.0.0" },
        },
      });
    case "ping":
      return respond({ result: {} });
    case "tools/list":
      return respond({
        result: {
          tools: definitions.map(({ name, description, input_schema: inputSchema }) => ({
            name,
            description,
            inputSchema,
            // WARNING: Claude Code takes readOnlyHint to mean that a call may run at once with others, and runs all other calls one by one.
            annotations: { readOnlyHint: runsAtOnce(name, behaviour.parallel_calls) },
          })),
        },
      });
    case "tools/call": {
      const { output, outcome, image } = await call(params);
      return respond({
        result: {
          content: [
            { type: "text", text: output === "" ? "(no output)" : output },
            ...(image === undefined
              ? []
              : [{ type: "image", data: image.base64, mimeType: image.mime }]),
          ],
          isError: outcome === "error",
        },
      });
    }
    default:
      return respond({ error: { code: UNKNOWN_METHOD, message: `No method ${method}` } });
  }
}

async function call(params: NonNullable<Request["params"]>): Promise<ToolResult> {
  const { name = "", arguments: given = {}, _meta: meta = {} } = params;
  const startedAt = performance.now();
  const result = await run(name, given);
  append(trace, {
    kind: "call",
    agent: setup.agent,
    id: textField(meta["claudecode/toolUseId"]),
    tool: name,
    input: given,
    output: result.output,
    outcome: result.outcome,
    ms: Math.round(performance.now() - startedAt),
  });
  return result;
}

async function run(name: string, given: Readonly<Record<string, unknown>>): Promise<ToolResult> {
  const definition = definitions.find((each) => each.name === name);
  const tool = tools[name];
  if (definition === undefined || tool === undefined) return failed(`There is no tool ${name}.`);
  const misfit = findMisfit(given, definition.input_schema);
  if (misfit !== undefined) return failed(`The input doesn't fit ${name}: ${misfit}`);
  try {
    return await tool(given);
  } catch (error) {
    return failed(`${name} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function end(): Promise<void> {
  shell.stopAll();
  await subagents.stopAll();
  process.exit(0);
}
