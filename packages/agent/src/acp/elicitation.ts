import type { ActivityOption, ActivityQuestion, ApiJSONObject } from "@nyte-ai/sdk/server";
import { list, num, record, str } from "../read.ts";
import type { Json } from "../read.ts";
import type { AcpAgent } from "./agents.ts";

/** The ACP reply to a form request. */
export type FormResponse =
  | { action: "accept"; content: ApiJSONObject }
  | { action: "cancel" }
  | { action: "decline" };

/** Questions in display order and the mapping back to the agent's fields. */
export interface QuestionForm {
  questions: ActivityQuestion[];
  respond(answers: readonly (readonly string[])[]): FormResponse;
}

interface Field {
  id: string;
  title?: string;
  description?: string;
  required: boolean;
  input: Input;
}

interface Bounds {
  min: number;
  max: number;
}

type Scalar = { kind: "boolean" } | { kind: "text" | "number" | "integer"; bounds: Bounds };

type Input =
  | Scalar
  | {
      kind: "choice";
      multiple: boolean;
      options: ActivityOption[];
      values: Map<string, string>;
      bounds: Bounds;
      other?: { id: string; bounds: Bounds };
    };

const activityLimit = 32;

/** Reads a session form only when Nyte can ask all its questions. */
export function parseForm(
  request: Json,
  dialect?: AcpAgent["questions"],
): QuestionForm | undefined {
  const message = str(request["message"])?.trim();
  const schema = record(request["requestedSchema"]);
  if (
    request["mode"] !== "form" ||
    !str(request["sessionId"])?.trim() ||
    message === undefined ||
    !schema ||
    (schema["type"] !== undefined && schema["type"] !== "object")
  ) {
    return undefined;
  }

  const fields = parseFields(schema, dialect);
  if (!fields || fields.length === 0 || fields.length > activityLimit) return undefined;

  const questions: ActivityQuestion[] = [];
  let bytes = 0;
  for (const { title, description, id, input } of fields) {
    const fallback = fields.length === 1 ? "Question" : `Question ${questions.length + 1}`;
    const header = description && title ? title : fallback;
    const question = description ?? title ?? (fields.length === 1 && message ? message : id);
    const asked: ActivityQuestion = { header, question };
    if (input.kind === "boolean") asked.options = [{ label: "Yes" }, { label: "No" }];
    if (input.kind === "choice") {
      asked.options = input.options;
      if (input.multiple) asked.multiple = true;
    }

    bytes += Buffer.byteLength(header) + Buffer.byteLength(question);
    for (const option of asked.options ?? []) {
      bytes += Buffer.byteLength(option.label) + Buffer.byteLength(option.description ?? "");
    }
    if (bytes > 16 * 1024) return undefined;
    questions.push(asked);
  }
  return { questions, respond: (answers) => respond(fields, answers) };
}

const questionId = /^q\d+$/u;

function parseFields(schema: Json, dialect: AcpAgent["questions"]): Field[] | undefined {
  const properties = record(schema["properties"]);
  const required = schema["required"] ?? [];
  if (!properties || !Array.isArray(required)) return undefined;
  const names = new Set<string>();
  for (const id of required) {
    if (typeof id !== "string" || !Object.hasOwn(properties, id) || names.has(id)) return undefined;
    names.add(id);
  }

  const fields = new Map<string, Field>();
  for (const [id, value] of Object.entries(properties)) {
    const property = record(value);
    if (!property || !validLabels(property) || !id || id.trim() !== id) return undefined;
    const input = parseInput(property);
    if (!input) return undefined;
    fields.set(id, {
      id,
      required: names.has(id),
      title: str(property["title"])?.trim() || undefined,
      description: str(property["description"])?.trim() || undefined,
      input,
    });
  }
  if (dialect === undefined) return [...fields.values()];
  const suffix = dialect === "antigravity" ? "_other" : "_custom";
  foldCompanions(fields, suffix);
  const ordered = [...fields.values()];
  if (dialect === "antigravity" && ordered.every(({ id }) => questionId.test(id))) {
    ordered.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  }
  return ordered;
}

function validLabels(schema: Json): boolean {
  return (
    typeof (schema["title"] ?? "") === "string" && typeof (schema["description"] ?? "") === "string"
  );
}

function foldCompanions(fields: Map<string, Field>, suffix: string): void {
  for (const { id, input } of fields.values()) {
    if (input.kind !== "choice" || !questionId.test(id)) continue;
    const other = fields.get(id + suffix);
    if (other?.input.kind !== "text" || other.required) continue;
    input.other = { id: other.id, bounds: other.input.bounds };
    fields.delete(other.id);
  }
}

function parseInput(property: Json): Input | undefined {
  const type = property["type"];
  if (property["const"] !== undefined || property["anyOf"] != null || property["allOf"] != null) {
    return undefined;
  }
  if (type !== "array" && property["items"] != null) return undefined;
  if (property["enum"] != null || property["oneOf"] != null) {
    return type === "string" ? choices("oneOf", property, { min: 1, max: 1 }) : undefined;
  }
  switch (type) {
    case "array": {
      const items = record(property["items"]);
      const bounds = counts(property["minItems"], property["maxItems"]);
      if (!items || !bounds) return undefined;
      if (items["type"] !== undefined && items["type"] !== "string") return undefined;
      return choices("anyOf", items, bounds);
    }
    case "string": {
      const bounds = counts(property["minLength"], property["maxLength"]);
      return bounds && { kind: "text", bounds };
    }
    case "integer":
    case "number": {
      const min = num(property["minimum"] ?? -Number.MAX_VALUE);
      const max = num(property["maximum"] ?? Number.MAX_VALUE);
      if (min === undefined || max === undefined || min > max) return undefined;
      return { kind: type, bounds: { min, max } };
    }
    case "boolean":
      return { kind: "boolean" };
    default:
      return undefined;
  }
}

function counts(lower: unknown, upper: unknown): Bounds | undefined {
  const min = num(lower ?? 0);
  const max = num(upper ?? Number.MAX_SAFE_INTEGER);
  if (min === undefined || max === undefined || min < 0 || max < 1 || min > max) return undefined;
  return Number.isSafeInteger(min) && Number.isSafeInteger(max) ? { min, max } : undefined;
}

function choices(kind: "oneOf" | "anyOf", schema: Json, bounds: Bounds): Input | undefined {
  const titled = schema[kind];
  if (titled != null && schema["enum"] != null) return undefined;
  const entries = list(titled ?? schema["enum"]);
  if (entries.length === 0 || entries.length > activityLimit || entries.length < bounds.min) {
    return undefined;
  }

  const options: ActivityOption[] = [];
  const values = new Map<string, string>();
  for (const entry of entries) {
    const option = record(entry);
    if (option && !validLabels(option)) return undefined;
    const value = str(titled == null ? entry : option?.["const"]);
    const title = str(option?.["title"])?.trim() || value?.trim();
    const description = str(option?.["description"])?.trim();
    if (value === undefined || !title) return undefined;
    let label = title;
    for (let n = 2; values.has(label); n++) label = `${title} (${n})`;
    options.push(description ? { label, description } : { label });
    values.set(label, value);
  }
  if (new Set(values.values()).size !== values.size) return undefined;
  return { kind: "choice", multiple: kind === "anyOf", options, values, bounds };
}

function respond(fields: Field[], answers: readonly (readonly string[])[]): FormResponse {
  const content = new Map<string, string | string[] | boolean | number>();
  for (const [index, { id, required, input }] of fields.entries()) {
    const given = answers[index] ?? [];
    if (given.length === 0) {
      if (required) return { action: "cancel" };
      continue;
    }
    if (given.length > 1 && (input.kind !== "choice" || !input.multiple)) {
      return { action: "cancel" };
    }
    if (input.kind !== "choice") {
      const value = scalarAnswer(input, given[0]);
      if (value === undefined) return { action: "cancel" };
      content.set(id, value);
      continue;
    }

    const { values, other, bounds } = input;
    const selected: string[] = [];
    for (const label of new Set(given)) {
      const value = values.get(label);
      if (value !== undefined) selected.push(value);
      else if (other && !content.has(other.id) && validText(label, other.bounds)) {
        content.set(other.id, label);
      } else return { action: "cancel" };
    }
    if (selected.length === 0 && !required) continue;
    if (!within(selected.length, bounds)) return { action: "cancel" };
    content.set(id, input.multiple ? selected : selected[0]);
  }
  return { action: "accept", content: Object.fromEntries(content) };
}

function scalarAnswer(input: Scalar, answer: string): string | number | boolean | undefined {
  switch (input.kind) {
    case "text":
      return validText(answer, input.bounds) ? answer : undefined;
    case "boolean":
      if (/^(yes|true)$/iu.test(answer)) return true;
      if (/^(no|false)$/iu.test(answer)) return false;
      return undefined;
    case "integer":
    case "number": {
      const value = Number(answer);
      if (!answer.trim() || !within(value, input.bounds)) return undefined;
      return input.kind === "number" || Number.isSafeInteger(value) ? value : undefined;
    }
  }
}

function validText(answer: string, bounds: Bounds): boolean {
  if (!answer.trim()) return false;
  if (bounds.min <= 1 && answer.length <= bounds.max) return true;
  return within(Array.from(answer).length, bounds);
}

function within(value: number, { min, max }: Bounds): boolean {
  return value >= min && value <= max;
}
