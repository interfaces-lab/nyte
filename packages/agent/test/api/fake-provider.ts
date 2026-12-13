import { createServer } from "node:http";
import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import type { Api } from "../../src/api/types.ts";

/** One request a fake provider got, read the same way whatever wire format it came in. */
export interface Asked {
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  /** The body as sent. */
  readonly body: Record<string, unknown>;
  readonly api: Api;
  readonly model: string;
  readonly system: string;
  /** Whether the transcript ends with the user's words or a tool's result. */
  readonly last: "user" | "tool";
  /** The text of the transcript's last message. */
  readonly said: string;
  /** How many images the transcript's last message holds. */
  readonly images: number;
  /** The names of the tools offered. */
  readonly tools: readonly string[];
}

/** What the fake answers with. Without `status` it streams a response of these parts. */
export interface Reply {
  readonly thinking?: string;
  readonly text?: string;
  readonly calls?: readonly {
    readonly id: string;
    readonly name: string;
    readonly input: unknown;
  }[];
  /** Refuses the request with this status and `error` as what it says. */
  readonly status?: number;
  readonly error?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly usage?: { readonly input: number; readonly output: number; readonly cached?: number };
  /** Ends the response as cut off at its output limit. */
  readonly cutOff?: boolean;
  /** Sends the first words, then nothing, until the request is aborted. */
  readonly hang?: boolean;
}

export interface FakeProvider {
  /** The base URL, without a path. */
  readonly url: string;
  readonly asked: Asked[];
  close(): Promise<void>;
}

/** Reads a path into JSON nobody typed: a key of an object or an index of an array at each step. */
export function dig(value: unknown, ...path: (string | number)[]): unknown {
  let at = value;

  for (const key of path) {
    if (typeof at !== "object" || at === null) return undefined;
    at = Object.getOwnPropertyDescriptor(at, key)?.value;
  }

  return at;
}

function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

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
  const model = String(body["model"]);
  const tools = items(body["tools"]);

  if (api === "anthropic-messages") {
    const results = items(content).filter((part) => dig(part, "type") === "tool_result");
    const said = items(content).filter((part) => dig(part, "type") !== "tool_result");

    return {
      path,
      headers,
      body,
      api,
      model,
      system: readText(body["system"]),
      last: said.length === 0 && results.length > 0 ? "tool" : "user",
      said: said.length === 0 ? readText(results) : readText(said),
      images: countImages(content),
      tools: tools.map((tool) => String(dig(tool, "name"))),
    };
  }

  if (api === "openai-responses") {
    const tool = dig(last, "type") === "function_call_output";

    return {
      path,
      headers,
      body,
      api,
      model,
      system: typeof body["instructions"] === "string" ? body["instructions"] : "",
      last: tool ? "tool" : "user",
      said: tool ? String(dig(last, "output")) : readText(content),
      images: countImages(content),
      tools: tools.map((each) => String(dig(each, "name"))),
    };
  }

  const first = dig(messages[0], "role");

  return {
    path,
    headers,
    body,
    api,
    model,
    system:
      first === "system" || first === "developer" ? readText(dig(messages[0], "content")) : "",
    last: dig(last, "role") === "tool" ? "tool" : "user",
    said: readText(content),
    images: countImages(content),
    tools: tools.map((each) => String(dig(each, "function", "name"))),
  };
}

function words(text: string): string[] {
  return text.match(/\s*\S+\s*/gu) ?? [];
}

type Send = (event: string | undefined, data: unknown) => void;

function anthropic(reply: Reply, send: Send): void {
  const usage = reply.usage ?? { input: 10, output: 5 };
  let index = 0;

  send("message_start", {
    type: "message_start",
    message: {
      usage: {
        input_tokens: usage.input - (usage.cached ?? 0),
        cache_read_input_tokens: usage.cached ?? 0,
        cache_creation_input_tokens: 0,
        output_tokens: 0,
      },
    },
  });

  if (reply.thinking !== undefined) {
    send("content_block_start", {
      type: "content_block_start",
      index,
      content_block: { type: "thinking", thinking: "" },
    });
    for (const word of words(reply.thinking)) {
      send("content_block_delta", {
        type: "content_block_delta",
        index,
        delta: { type: "thinking_delta", thinking: word },
      });
    }
    send("content_block_delta", {
      type: "content_block_delta",
      index,
      delta: { type: "signature_delta", signature: "sig-1" },
    });
    send("content_block_stop", { type: "content_block_stop", index: index++ });
  }

  if (reply.text !== undefined) {
    send("content_block_start", {
      type: "content_block_start",
      index,
      content_block: { type: "text", text: "" },
    });
    for (const word of words(reply.text)) {
      send("content_block_delta", {
        type: "content_block_delta",
        index,
        delta: { type: "text_delta", text: word },
      });
    }
    if (reply.hang === true) return;
    send("content_block_stop", { type: "content_block_stop", index: index++ });
  }

  for (const call of reply.calls ?? []) {
    const json = typeof call.input === "string" ? call.input : JSON.stringify(call.input);

    send("content_block_start", {
      type: "content_block_start",
      index,
      content_block: { type: "tool_use", id: call.id, name: call.name, input: {} },
    });
    send("content_block_delta", {
      type: "content_block_delta",
      index,
      delta: { type: "input_json_delta", partial_json: json.slice(0, 3) },
    });
    send("content_block_delta", {
      type: "content_block_delta",
      index,
      delta: { type: "input_json_delta", partial_json: json.slice(3) },
    });
    send("content_block_stop", { type: "content_block_stop", index: index++ });
  }

  send("message_delta", {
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
  send("message_stop", { type: "message_stop" });
}

function responses(reply: Reply, send: Send): void {
  const usage = reply.usage ?? { input: 10, output: 5 };
  let index = 0;

  if (reply.thinking !== undefined) {
    send(undefined, {
      type: "response.output_item.added",
      output_index: index,
      item: { type: "reasoning", id: "rs_1" },
    });
    for (const word of words(reply.thinking)) {
      send(undefined, {
        type: "response.reasoning_summary_text.delta",
        output_index: index,
        delta: word,
      });
    }
    send(undefined, {
      type: "response.output_item.done",
      output_index: index++,
      item: {
        type: "reasoning",
        id: "rs_1",
        encrypted_content: "sealed-1",
        summary: [{ type: "summary_text", text: reply.thinking }],
      },
    });
  }

  if (reply.text !== undefined) {
    send(undefined, {
      type: "response.output_item.added",
      output_index: index,
      item: { type: "message", id: "msg_1" },
    });
    for (const word of words(reply.text)) {
      send(undefined, { type: "response.output_text.delta", output_index: index, delta: word });
    }
    if (reply.hang === true) return;
    send(undefined, {
      type: "response.output_item.done",
      output_index: index++,
      item: { type: "message", id: "msg_1", content: [{ type: "output_text", text: reply.text }] },
    });
  }

  for (const call of reply.calls ?? []) {
    const json = typeof call.input === "string" ? call.input : JSON.stringify(call.input);

    send(undefined, {
      type: "response.output_item.added",
      output_index: index,
      item: {
        type: "function_call",
        id: `fc_${call.id}`,
        call_id: call.id,
        name: call.name,
        arguments: "",
      },
    });
    send(undefined, {
      type: "response.function_call_arguments.delta",
      output_index: index,
      delta: json,
    });
    send(undefined, {
      type: "response.output_item.done",
      output_index: index++,
      item: {
        type: "function_call",
        id: `fc_${call.id}`,
        call_id: call.id,
        name: call.name,
        arguments: json,
      },
    });
  }

  send(undefined, {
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
    send(undefined, { choices: [{ index: 0, delta, finish_reason: finish }] });

  for (const word of words(reply.thinking ?? "")) chunk({ reasoning_content: word });
  for (const word of words(reply.text ?? "")) chunk({ content: word });
  if (reply.hang === true) return;

  (reply.calls ?? []).forEach((call, index) => {
    const json = typeof call.input === "string" ? call.input : JSON.stringify(call.input);

    chunk({
      tool_calls: [
        { index, id: call.id, type: "function", function: { name: call.name, arguments: "" } },
      ],
    });
    chunk({ tool_calls: [{ index, function: { arguments: json } }] });
  });
  chunk(
    {},
    reply.cutOff === true ? "length" : (reply.calls ?? []).length > 0 ? "tool_calls" : "stop",
  );
  send(undefined, {
    choices: [],
    usage: {
      prompt_tokens: usage.input,
      completion_tokens: usage.output,
      prompt_tokens_details: { cached_tokens: usage.cached ?? 0 },
    },
  });
}

function stream(api: Api, reply: Reply, response: ServerResponse): void {
  const send: Send = (event, data) => {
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

/**
 * A model provider on this machine's loopback that speaks all three wire formats, each at its
 * own path, and answers every request with what `answer` gives for it.
 */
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
