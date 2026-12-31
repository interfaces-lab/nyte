import type { Model } from "@nyte-ai/ai/model";
import type { Json } from "../../read.ts";
import { extractText } from "../types.ts";
import type {
  AssistantMessage,
  Auth,
  ImagePart,
  ModelRequest,
  TextPart,
  Tool,
  ToolResultMessage,
} from "../types.ts";
import type { Reply } from "./reply.ts";

/** Each format prepares a request and reads events into the same reply. */
export type RequestFormat = (
  model: Model,
  request: ModelRequest,
  auth: Auth,
  reply: Reply,
) => {
  path: string;
  headers: Readonly<Record<string, string>>;
  body: Json;
  onEvent: (event: Json) => void;
};

/** OpenAI receives the images returned by a tool as a following user message. */
export function splitToolResult({ content, name }: ToolResultMessage) {
  const images: (TextPart | ImagePart)[] = content.filter((part) => part.type === "image");
  if (images.length) images.unshift({ type: "text", text: `The images ${name} returned:` });
  return { text: extractText(content, "\n") || "(no output)", images };
}

/** Encodes a tool schema for both OpenAI request formats. */
export function functionTool({ name, description, input }: Tool) {
  return { name, description, parameters: { type: "object", ...input } };
}

/** Keeps call IDs within the provider's alphabet and length limit. */
export function sanitizeCallId(id: string): string {
  return id.replaceAll(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 64);
}

/** Only the model that wrote a signature may see it again. */
export function matchesModelOrigin(message: AssistantMessage, model: Model): boolean {
  return (
    message.provider === model.provider && message.api === model.api && message.model === model.id
  );
}

/** Caps the requested output at the model's limit. */
export function resolveMaxTokens(model: Model, request: ModelRequest): number {
  return Math.min(request.maxTokens ?? model.maxTokens, model.maxTokens);
}
