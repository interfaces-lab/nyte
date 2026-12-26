import { createServer } from "node:http";
import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import type { Api } from "@nyte-ai/ai/model";

export interface Asked {
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: Record<string, unknown>;
  readonly api: Api;
  readonly model: string;
  readonly system: string;
  readonly last: "user" | "tool";
  readonly said: string;
  readonly images: number;
  readonly tools: readonly string[];
}

export interface Reply {
  readonly thinking?: string;
  readonly text?: string;
  readonly calls?: readonly {
    readonly id: string;
    readonly name: string;
    readonly input: unknown;
  }[];
  readonly status?: number;
  readonly error?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly usage?: { readonly input: number; readonly output: number; readonly cached?: number };
  readonly cutOff?: boolean;
  readonly hang?: boolean;
}

export interface FakeProvider {
  readonly url: string;
  readonly asked: Asked[];
  close(): Promise<void>;
}

export function dig(value: unknown, ...path: (string | number)[]): unknown {
  let at = value;
  for (const key of path) {
    if (typeof at !== "object" || at === null) return undefined;
    at = Object.getOwnPropertyDescriptor(at, key)?.value;
  }
  return at;
}

const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const words = (text: string): string[] => text.match(/\s*\S+\s*/gu) ?? [];
const callJson = (input: unknown): string =>
  typeof input === "string" ? input : JSON.stringify(input);

function readText(content: unknown): string {
  if (typeof content === "string") return content;
  return items(content)
    .map((part) => {
      const text = dig(part, "text");
      return typeof text === "string" ? text : readText(dig(part, "content"));
    })
    .join("");
}

function countImages(content: unknown): number {
  return items(content).reduce((count: number, part) => {
    const type = dig(part, "type");
    const image = type === "image" || type === "input_image" || type === "image_url";
    return count + (image ? 1 : 0) + countImages(dig(part, "content"));
  }, 0);
}

function read(path: string, headers: IncomingHttpHeaders, body: Record<string, unknown>): Asked {
  const api: Api = path.endsWith("/messages")
    ? "anthropic-messages"
    : path.endsWith("/responses")
      ? "openai-responses"
      : "openai-completions";
  const messages = items(api === "openai-responses" ? body["input"] : body["messages"]);
  const last = messages.at(-1);
  const content = dig(last, "content");
  const tools = items(body["tools"]);
  const base = {
    path,
    headers,
    body,
    api,
    model: String(body["model"]),
    images: countImages(content),
  };
  if (api === "anthropic-messages") {
    const results = items(content).filter((part) => dig(part, "type") === "tool_result");
    const said = items(content).filter((part) => dig(part, "type") !== "tool_result");
    return {
      ...base,
      system: readText(body["system"]),
      last: said.length === 0 && results.length > 0 ? "tool" : "user",
      said: said.length === 0 ? readText(results) : readText(said),
      tools: tools.map((tool) => String(dig(tool, "name"))),
    };
  }
  if (api === "openai-responses") {
    const tool = dig(last, "type") === "function_call_output";
    return {
      ...base,
      system:
        dig(messages[0], "role") === "developer" || dig(messages[0], "role") === "system"
          ? readText(dig(messages[0], "content"))
          : "",
      last: tool ? "tool" : "user",
      said: tool ? String(dig(last, "output")) : readText(content),
      tools: tools.map((each) => String(dig(each, "name"))),
    };
  }
  const first = dig(messages[0], "role");
  return {
    ...base,
    system:
      first === "system" || first === "developer" ? readText(dig(messages[0], "content")) : "",
    last: dig(last, "role") === "tool" ? "tool" : "user",
    said: readText(content),
    tools: tools.map((each) => String(dig(each, "function", "name"))),
  };
}

type Send = (data: unknown, event?: string) => void;

function anthropic(reply: Reply, send: Send): void {
  const usage = reply.usage ?? { input: 10, output: 5 };
  let index = 0;
  const block = (content_block: object, deltas: object[], hang = false): void => {
    send({ type: "content_block_start", index, content_block });
    for (const delta of deltas) send({ type: "content_block_delta", index, delta });
    if (!hang) send({ type: "content_block_stop", index: index++ });
  };

  send(
    {
      type: "message_start",
      message: {
        usage: {
          input_tokens: usage.input - (usage.cached ?? 0),
          cache_read_input_tokens: usage.cached ?? 0,
          cache_creation_input_tokens: 0,
          output_tokens: 0,
        },
      },
    },
    "message_start",
  );
  if (reply.thinking !== undefined) {
    block({ type: "thinking", thinking: "" }, [
      ...words(reply.thinking).map((thinking) => ({ type: "thinking_delta", thinking })),
      { type: "signature_delta", signature: "sig-1" },
    ]);
  }
  if (reply.text !== undefined) {
    block(
      { type: "text", text: "" },
      words(reply.text).map((text) => ({ type: "text_delta", text })),
      reply.hang === true,
    );
    if (reply.hang === true) return;
  }
  for (const call of reply.calls ?? []) {
    const json = callJson(call.input);
    block(
      { type: "tool_use", id: call.id, name: call.name, input: {} },
      [
        { type: "input_json_delta", partial_json: json.slice(0, 3) },
        { type: "input_json_delta", partial_json: json.slice(3) },
      ],
      reply.hang === true,
    );
    if (reply.hang === true) return;
  }
  send({
    type: "message_delta",
    delta: {
      stop_reason:
        reply.cutOff === true
          ? "max_tokens"
          : (reply.calls ?? []).length > 0
            ? "tool_use"
            : "end_turn",
    },
    usage: { output_tokens: usage.output },
  });
  send({ type: "message_stop" });
}

function responses(reply: Reply, send: Send): void {
  const usage = reply.usage ?? { input: 10, output: 5 };
  let index = 0;
  const emit = (
    added: object,
    deltaType: string,
    chunks: string[],
    done: object,
    hang = false,
  ): void => {
    send({ type: "response.output_item.added", output_index: index, item: added });
    for (const delta of chunks) send({ type: deltaType, output_index: index, delta });
    if (!hang) send({ type: "response.output_item.done", output_index: index++, item: done });
  };

  if (reply.thinking !== undefined) {
    emit(
      { type: "reasoning", id: "rs_1" },
      "response.reasoning_summary_text.delta",
      words(reply.thinking),
      {
        type: "reasoning",
        id: "rs_1",
        encrypted_content: "sealed-1",
        summary: [{ type: "summary_text", text: reply.thinking }],
      },
    );
  }
  if (reply.text !== undefined) {
    emit(
      { type: "message", id: "msg_1" },
      "response.output_text.delta",
      words(reply.text),
      { type: "message", id: "msg_1", content: [{ type: "output_text", text: reply.text }] },
      reply.hang === true,
    );
    if (reply.hang === true) return;
  }
  for (const call of reply.calls ?? []) {
    const json = callJson(call.input);
    const item = { type: "function_call", id: `fc_${call.id}`, call_id: call.id, name: call.name };
    emit({ ...item, arguments: "" }, "response.function_call_arguments.delta", [json], {
      ...item,
      arguments: json,
    });
  }
  send({
    type: reply.cutOff === true ? "response.incomplete" : "response.completed",
    response: {
      usage: {
        input_tokens: usage.input,
        input_tokens_details: { cached_tokens: usage.cached ?? 0 },
        output_tokens: usage.output,
      },
    },
  });
}

function completions(reply: Reply, send: Send): void {
  const usage = reply.usage ?? { input: 10, output: 5 };
  const chunk = (delta: unknown, finish: string | null = null): void =>
    send({ choices: [{ index: 0, delta, finish_reason: finish }] });

  for (const word of words(reply.thinking ?? "")) chunk({ reasoning_content: word });
  for (const word of words(reply.text ?? "")) chunk({ content: word });
  if (reply.hang === true) return;
  (reply.calls ?? []).forEach((call, index) => {
    chunk({
      tool_calls: [
        { index, id: call.id, type: "function", function: { name: call.name, arguments: "" } },
      ],
    });
    chunk({ tool_calls: [{ index, id: "", function: { arguments: callJson(call.input) } }] });
  });
  chunk(
    {},
    reply.cutOff === true ? "length" : (reply.calls ?? []).length > 0 ? "tool_calls" : "stop",
  );
  send({
    choices: [],
    usage: {
      prompt_tokens: usage.input,
      completion_tokens: usage.output,
      prompt_tokens_details: { cached_tokens: usage.cached ?? 0 },
    },
  });
}

function stream(api: Api, reply: Reply, response: ServerResponse): void {
  const send: Send = (data, event) => {
    response.write(
      `${event === undefined ? "" : `event: ${event}\n`}data: ${JSON.stringify(data)}\n\n`,
    );
  };
  response.writeHead(200, { "content-type": "text/event-stream", ...reply.headers });
  if (api === "anthropic-messages") anthropic(reply, send);
  else if (api === "openai-responses") responses(reply, send);
  else completions(reply, send);
  if (reply.hang === true) return;
  if (api !== "anthropic-messages") response.write("data: [DONE]\n\n");
  response.end();
}

export async function fakeProvider(
  answer: (asked: Asked) => Reply | Promise<Reply>,
): Promise<FakeProvider> {
  const asked: Asked[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      void (async () => {
        const got = read(
          request.url ?? "",
          request.headers,
          JSON.parse(Buffer.concat(chunks).toString("utf8")),
        );
        asked.push(got);
        const reply = await answer(got);
        if (reply.status === undefined) {
          stream(got.api, reply, response);
        } else {
          response.writeHead(reply.status, {
            "content-type": "application/json",
            ...reply.headers,
          });
          response.end(JSON.stringify({ error: { message: reply.error ?? "refused" } }));
        }
      })().catch((error: unknown) => {
        response.writeHead(500).end(String(error));
      });
    });
  });

  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The fake provider has no port.");
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    asked,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((closed) => server.close(() => closed()));
    },
  };
}
