import { classify } from "../failure.ts";
import { list, number, record, text } from "../read.ts";
import { priced, thinkingSent } from "../types.ts";
import type {
  AssistantMessage,
  Auth,
  Failure,
  ImagePart,
  Model,
  Request,
  StreamEvent,
  TextPart,
  ThinkingPart,
  ToolCallPart,
  Wire,
} from "../types.ts";
import { failed, wasRefused, join, post, toolInput } from "./http.ts";

type Item = Record<string, unknown>;

function userContent(content: readonly (TextPart | ImagePart)[]): string | Item[] {
  if (content.every((part) => part.type === "text")) {
    return content.map((part) => (part.type === "text" ? part.text : "")).join("\n") || "(no text)";
  }

  return content.map((part): Item =>
    part.type === "image"
      ? { type: "image_url", image_url: { url: `data:${part.mime};base64,${part.base64}` } }
      : { type: "text", text: part.text },
  );
}

function namesFieldsAsOpenAI(model: Model): boolean {
  return model.baseUrl.includes("api.openai.com");
}

function messages(request: Request, model: Model): Item[] {
  const developer =
    model.compat?.["supportsDeveloperRole"] ?? (namesFieldsAsOpenAI(model) && model.reasoning);
  const named = model.compat?.["requiresToolResultName"] === true;
  const out: Item[] =
    request.system === ""
      ? []
      : [{ role: developer === true ? "developer" : "system", content: request.system }];

  for (const message of request.messages) {
    if (message.role === "user") {
      out.push({ role: "user", content: userContent(message.content) });
    } else if (message.role === "tool") {
      const said = message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n");
      const images = message.content.filter((part) => part.type === "image");

      out.push({
        role: "tool",
        tool_call_id: message.call,
        ...(named ? { name: message.name } : {}),
        content: said === "" ? "(no output)" : said,
      });

      if (images.length > 0) {
        out.push({
          role: "user",
          content: userContent([
            { type: "text", text: `The images ${message.name} returned:` },
            ...images,
          ]),
        });
      }
    } else {
      const said = message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("");
      const calls = message.content.flatMap((part) =>
        part.type === "tool_call"
          ? [
              {
                id: part.id,
                type: "function",
                function: { name: part.name, arguments: JSON.stringify(part.input) },
              },
            ]
          : [],
      );

      if (said.trim() === "" && calls.length === 0) continue;
      out.push({
        role: "assistant",
        content:
          said === ""
            ? model.compat?.["requiresNonNullAssistantContent"] === true
              ? ""
              : null
            : said,
        ...(calls.length === 0 ? {} : { tool_calls: calls }),
      });
    }
  }

  return out;
}

function body(model: Model, request: Request): Item {
  const effort = thinkingSent(model, request.thinking);
  const maxField =
    model.compat?.["maxTokensField"] ??
    (namesFieldsAsOpenAI(model) ? "max_completion_tokens" : "max_tokens");
  const tools = request.tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: { type: "object", ...tool.input },
    },
  }));

  return {
    ...model.params,
    model: model.id,
    stream: true,
    stream_options:
      model.compat?.["supportsUsageInStreaming"] === false ? undefined : { include_usage: true },
    messages: messages(request, model),
    tools: tools.length === 0 ? undefined : tools,
    [typeof maxField === "string" ? maxField : "max_tokens"]: Math.min(
      request.maxTokens ?? model.maxTokens,
      model.maxTokens,
    ),
    reasoning_effort:
      effort === undefined || model.compat?.["supportsReasoningEffort"] === false
        ? undefined
        : effort,
  };
}

/** OpenAI's Chat Completions API, which most local servers and proxies speak. */
export function completionsWire(fetcher: typeof fetch): Wire {
  return {
    api: "openai-completions",

    async *stream(model, request, auth: Auth, signal): AsyncGenerator<StreamEvent> {
      const calls = new Map<number, { id: string; name: string; json: string }>();
      const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      let said = "";
      let thought = "";
      let finished: string | undefined;
      let failure: Failure | undefined;

      const finish = (): AssistantMessage => {
        const content: (TextPart | ThinkingPart | ToolCallPart)[] = [];

        if (thought !== "") content.push({ type: "thinking", text: thought });
        if (said !== "") content.push({ type: "text", text: said });

        for (const [, call] of [...calls.entries()].toSorted(([left], [right]) => left - right)) {
          const read = toolInput(call.json);

          content.push({
            type: "tool_call",
            id: call.id,
            name: call.name,
            input: read.input,
            inputError: read.error,
          });
        }

        const message: AssistantMessage = {
          role: "assistant",
          content,
          provider: model.provider,
          api: model.api,
          model: model.id,
          usage: priced(model, tokens),
          stop: calls.size > 0 ? "tool_use" : finished === "length" ? "length" : "stop",
        };

        return failure === undefined ? message : failed(model, failure, message);
      };

      try {
        const sent = await post(
          join(model.baseUrl, "chat/completions"),
          {
            ...(auth.key === undefined ? {} : { authorization: `Bearer ${auth.key}` }),
            ...auth.headers,
          },
          body(model, request),
          signal,
          fetcher,
        );

        if (wasRefused(sent)) {
          yield { type: "done", message: failed(model, sent) };

          return;
        }

        for await (const { data } of sent.events) {
          const chunk = record(data);
          const error = record(chunk?.["error"]);

          if (error !== undefined) {
            const message =
              text(error["message"]) ?? "The provider ended the response with an error.";

            failure = { class: classify(undefined, message), message };

            continue;
          }

          const usage = record(chunk?.["usage"]);

          if (usage !== undefined) {
            const cached = number(record(usage["prompt_tokens_details"])?.["cached_tokens"]) ?? 0;

            tokens.input = Math.max(0, (number(usage["prompt_tokens"]) ?? 0) - cached);
            tokens.cacheRead = cached;
            tokens.output = number(usage["completion_tokens"]) ?? 0;
          }

          const choice = record(list(chunk?.["choices"])[0]);
          const delta = record(choice?.["delta"]);
          const words = text(delta?.["content"]);
          const reasoning = text(delta?.["reasoning_content"]) ?? text(delta?.["reasoning"]);

          finished = text(choice?.["finish_reason"]) ?? finished;

          if (reasoning !== undefined && reasoning !== "") {
            thought += reasoning;
            yield { type: "thinking", index: 0, text: reasoning };
          }

          if (words !== undefined && words !== "") {
            said += words;
            yield { type: "text", index: 1, text: words };
          }

          for (const entry of list(delta?.["tool_calls"])) {
            const call = record(entry);
            const index = number(call?.["index"]) ?? 0;
            const made = record(call?.["function"]);
            const held = calls.get(index) ?? { id: "", name: "", json: "" };

            calls.set(index, {
              id: text(call?.["id"]) ?? held.id,
              name: held.name + (text(made?.["name"]) ?? ""),
              json: held.json + (text(made?.["arguments"]) ?? ""),
            });
          }
        }

        if (
          failure === undefined &&
          finished === undefined &&
          model.compat?.["supportsFinishReason"] !== false
        ) {
          failure = {
            class: "network",
            message: "The provider's response ended before it was finished.",
          };
        }
      } catch (error) {
        failure = signal.aborted
          ? { class: "aborted", message: "The request was stopped." }
          : { class: "network", message: error instanceof Error ? error.message : String(error) };
      }

      yield { type: "done", message: finish() };
    },
  };
}
