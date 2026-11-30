import { Compile } from "typebox/compile";
import type { Validator } from "typebox/compile";
import { Guard } from "typebox/guard";
import { OPERATIONS } from "./operations/index.ts";
import { SdkError } from "../errors.ts";
import type { Declaration } from "../declaration.ts";
import type { Json } from "../json.ts";
import type { Schema } from "../schema.ts";
import type { ValidationIssue } from "../errors.ts";
import type {
  ByteName,
  CallName,
  OperationInput,
  OperationName,
  OperationOutput,
} from "./declarations.ts";
import { encodeBase64 } from "./base64.ts";
import { unchecked } from "./json-text.ts";
import { rawPart } from "./raw-parts.ts";

type Node = Readonly<Record<string, unknown>>;

type Definitions = Readonly<Record<string, Node>>;

type Path = readonly (string | number)[];

type Plan = Inert | Composite | Choice;

interface Inert {
  readonly form: "inert";
}

interface Composite {
  readonly form: "composite";
  readonly properties: Map<string, Plan> | null;
  rest: Plan | null;
  items: Items | null;
  readonly nulled: string[];
}

interface Items {
  readonly plan: Plan;
  readonly kinds: ReadonlySet<string> | null;
  readonly reads: (value: unknown) => boolean;
}

interface Choice {
  readonly form: "choice";
  readonly members: Candidate[];
  readonly kinded: Map<string, readonly Candidate[]>;
  readonly unkinded: Candidate[];
}

interface Candidate {
  readonly plan: Plan;
  readonly kinds: ReadonlySet<string> | null;
  readonly check: (value: unknown) => boolean;
}

const INERT: Inert = { form: "inert" };

const PRIMITIVE_TYPES = new Set(["string", "number", "integer", "boolean", "null"]);

const rows: {
  readonly [N in OperationName]: Declaration<OperationInput<N>, OperationOutput<N>>;
} = OPERATIONS;

const plans = new WeakMap<Schema<unknown>, Plan>();

const BYTE_ROWS = {
  "connection.blob": true,
  "files.bytes": true,
  "documents.bytes": true,
  "page.capture": true,
} as const satisfies Readonly<Record<ByteName, true>>;

export function namesOperation(name: string): name is OperationName {
  return Object.hasOwn(OPERATIONS, name);
}

export function answersOnce(name: OperationName): name is CallName {
  const { kind } = OPERATIONS[name];

  return kind === "query" || kind === "command" || kind === "receipt";
}

export function answersBytes(name: OperationName): name is ByteName {
  return Object.hasOwn(BYTE_ROWS, name);
}

export function decodeInput<N extends OperationName>(name: N, value: unknown): OperationInput<N> {
  const schema = rows[name].input;
  const input = validated(schema, value);
  const unknown: Unknown[] = [];
  collect(plan(schema), value, [], unknown);

  if (unknown.length > 0) {
    throw new SdkError(
      "invalid",
      `${name} does not take ${unknown.map((field) => pointer(field.path)).join(", ")}${sharedTakes(unknown)}.`,
      {
        issues: unknown.map((field) => ({
          severity: "error",
          path: field.path,
          message: `Unknown field; ${takesText(field.takes)}.`,
        })),
      },
    );
  }

  return input;
}

export function encodeInput<N extends OperationName>(_name: N, input: OperationInput<N>): Json {
  return toJson(input) ?? null;
}

export function encodeOutput<N extends OperationName>(name: N, value: OperationOutput<N>): Json {
  return encode(plan(rows[name].output), value) ?? null;
}

export function decodeOutput<N extends OperationName>(name: N, value: unknown): OperationOutput<N> {
  const schema = rows[name].output;
  const result = schema["~standard"].validate(value);

  if (!(result instanceof Promise) && result.issues === undefined) return result.value;

  return validated(schema, known(plan(schema), value));
}

function validated<T>(schema: Schema<T>, value: unknown): T {
  const result = schema["~standard"].validate(value);

  if (result instanceof Promise) throw new SdkError("internal", "A wire schema is asynchronous.");

  if (result.issues === undefined) return result.value;

  const issues = result.issues.map((issue): ValidationIssue => ({
    severity: "error",
    path: (issue.path ?? []).map((segment) => {
      const key = typeof segment === "object" ? segment.key : segment;

      return typeof key === "number" ? key : String(key);
    }),
    message: issue.message,
  }));

  throw new SdkError(
    "invalid",
    issues.map((issue) => `${pointer(issue.path)}: ${issue.message}`).join("; "),
    { issues },
  );
}

function plan(schema: Schema<unknown>): Plan {
  const cached = plans.get(schema);

  if (cached !== undefined) return cached;

  const built = compilePlan(
    schema["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
    {},
    new Map(),
  );

  plans.set(schema, built);

  return built;
}

function compilePlan(start: Node, scope: Definitions, memo: Map<Node, Plan>): Plan {
  const resolved = resolve(start, scope);

  if (resolved === null) return INERT;
  const { node, definitions } = resolved;
  const cached = memo.get(node);

  if (cached !== undefined) return cached;

  if (Guard.IsArray(node.anyOf)) {
    const choice: Choice = { form: "choice", members: [], kinded: new Map(), unkinded: [] };
    memo.set(node, choice);

    for (const entry of node.anyOf) {
      const member = readNode(entry);

      if (member === null) continue;
      let validator: Validator | null = null;
      choice.members.push({
        plan: compilePlan(member, definitions, memo),
        kinds: readKinds(member, definitions, new Map()),
        check: (value) => (validator ??= Compile(definitions, member)).Check(value),
      });
    }

    if (choice.members.every((candidate) => candidate.plan === INERT)) {
      memo.set(node, INERT);

      return INERT;
    }

    const kinds = new Set(choice.members.flatMap((candidate) => [...(candidate.kinds ?? [])]));

    for (const kind of kinds) {
      choice.kinded.set(
        kind,
        choice.members.filter((candidate) => candidate.kinds?.has(kind) ?? true),
      );
    }
    choice.unkinded.push(...choice.members.filter((candidate) => candidate.kinds === null));

    return choice;
  }

  if (typeof node.type === "string" && PRIMITIVE_TYPES.has(node.type)) {
    memo.set(node, INERT);

    return INERT;
  }

  const declared = readNode(node.properties);
  const properties = declared === null ? null : new Map<string, Plan>();

  const composite: Composite = {
    form: "composite",
    properties,
    rest: null,
    items: null,
    nulled: [],
  };

  memo.set(node, composite);

  for (const [key, property] of Object.entries(declared ?? {})) {
    const child = readNode(property);

    if (child !== null) properties?.set(key, compilePlan(child, definitions, memo));
  }

  const rest = readRest(node);
  composite.rest = rest === null ? null : compilePlan(rest, definitions, memo);
  const items = readNode(node.items);

  if (items !== null) {
    let validator: Validator | null = null;
    composite.items = {
      plan: compilePlan(items, definitions, memo),
      kinds: readKinds(items, definitions, new Map()),
      reads: (value) => (validator ??= Compile(definitions, items)).Check(value),
    };
  }

  for (const key of Guard.IsArray(node.required) ? node.required : []) {
    if (typeof key !== "string" || declared === null || !Object.hasOwn(declared, key)) continue;
    const property = readNode(declared[key]);

    if (property !== null && accepts(property, definitions)) composite.nulled.push(key);
  }

  return composite;
}

interface Unknown {
  readonly path: Path;
  readonly takes: readonly string[];
}

function sharedTakes(unknown: readonly Unknown[]): string {
  const parents = new Set(unknown.map((field) => pointer(field.path.slice(0, -1))));
  const first = unknown[0];

  return parents.size === 1 && first !== undefined ? `; ${takesText(first.takes)}` : "";
}

function takesText(takes: readonly string[]): string {
  return takes.length === 0 ? "it takes no fields" : `it takes ${takes.join(", ")}`;
}

function collect(plan: Plan, value: unknown, path: (string | number)[], found: Unknown[]): void {
  if (plan.form === "inert") return;

  if (plan.form === "choice") {
    const member = select(plan, value);

    if (member !== null) collect(member, value, path, found);

    return;
  }

  if (Array.isArray(value)) {
    const { items } = plan;

    if (items !== null && items.plan.form !== "inert") {
      for (let index = 0; index < value.length; index += 1) {
        path.push(index);
        collect(items.plan, value[index], path, found);
        path.pop();
      }
    }

    return;
  }

  if (!Guard.IsObjectNotArray(value)) return;
  const { properties, rest } = plan;

  if (properties === null && rest === INERT) return;

  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const known = properties === null ? rest : (properties.get(key) ?? rest);

    if (known === null) {
      found.push({
        path: [...path, key],
        takes: properties === null ? [] : [...properties.keys()],
      });
    } else if (known.form !== "inert") {
      path.push(key);
      collect(known, value[key], path, found);
      path.pop();
    }
  }
}

function encode(plan: Plan, value: unknown): Json | undefined {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;

  if (typeof value === "number") return Number.isFinite(value) ? value : null;

  if (typeof value !== "object") return undefined;

  if (value instanceof Uint8Array) return encodeBase64(value);

  if (plan.form === "inert") return toJsonObject(value);

  if (plan.form === "choice") {
    if (!(value instanceof Map)) {
      const candidates = candidatesFor(plan, readKind(value));
      const only = candidates[0];

      if (candidates.length === 0) return toJsonObject(value);

      if (candidates.length === 1 && only !== undefined) return encode(only.plan, value);
    }

    const json = toJsonObject(value);

    if (json === undefined) return undefined;
    const member = select(plan, json);

    return member === null ? json : encode(member, json);
  }

  const items = plan.items;

  if (Array.isArray(value)) {
    return items === null ? encodeItems(value, INERT) : encodeItems(value, items.plan);
  }

  if (value instanceof Set) {
    return encodeItems([...value], items === null ? INERT : items.plan);
  }

  if (plan.properties === null && plan.rest === null) return toJsonObject(value);

  return encodeFields(value, plan.properties, plan.rest, plan.nulled);
}

function encodeItems(value: readonly unknown[], plan: Plan): Json {
  let copy: Json[] | null = null;
  const inert = plan.form === "inert";

  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    let json: Json;

    if (item === null || typeof item === "boolean" || typeof item === "string") {
      json = item;
    } else if (typeof item === "number") {
      json = Number.isFinite(item) ? item : null;
    } else if (inert && typeof item === "object" && item instanceof Uint8Array) {
      json = encodeBase64(item);
    } else {
      json = encode(plan, item) ?? null;
    }

    if (copy === null) {
      if (json === item) continue;
      copy = [];

      for (let prev = 0; prev < index; prev += 1) copy.push(walked(value[prev]));
    }

    copy.push(json);
  }

  return copy ?? walked(value);
}

function encodeFields(
  value: object,
  properties: ReadonlyMap<string, Plan> | null,
  rest: Plan | null,
  nulled: readonly string[],
): Json {
  if (value instanceof Map) {
    const record: Record<string, Json> = {};

    for (const entry of value) {
      const key = String(entry[0]);
      const target = properties === null ? rest : (properties.get(key) ?? rest);
      const json = target === null ? undefined : encode(target, entry[1]);

      if (json !== undefined) put(record, key, json);
    }

    for (let index = 0; index < nulled.length; index += 1) {
      const key = nulled[index] ?? "";

      if (!Object.hasOwn(record, key)) put(record, key, null);
    }

    return record;
  }

  if (!Guard.IsObjectNotArray(value)) return {};

  let copy: Record<string, Json> | null =
    Object.getPrototypeOf(value) === Object.prototype ? null : {};

  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const item = value[key];
    const target = properties === null ? rest : (properties.get(key) ?? rest);
    let json: Json | undefined;

    if (target === null) {
      json = undefined;
    } else if (item === null || typeof item === "boolean" || typeof item === "string") {
      json = item;
    } else if (typeof item === "number") {
      json = Number.isFinite(item) ? item : null;
    } else {
      json = encode(target, item);
    }

    if (copy === null) {
      if (json !== undefined && json === item) continue;
      copy = copyFieldsBefore(value, key);
    }

    if (json !== undefined) put(copy, key, json);
  }

  for (let index = 0; index < nulled.length; index += 1) {
    const key = nulled[index] ?? "";

    if (!Object.hasOwn(copy ?? value, key)) {
      copy ??= copyFieldsAll(value);
      put(copy, key, null);
    }
  }

  return copy ?? walked(value);
}

function copyFieldsBefore(
  value: Readonly<Record<string, unknown>>,
  stopKey: string,
): Record<string, Json> {
  const copy: Record<string, Json> = {};

  for (const key in value) {
    if (key === stopKey) break;

    if (Object.hasOwn(value, key)) put(copy, key, walked(value[key]));
  }

  return copy;
}

function copyFieldsAll(value: Readonly<Record<string, unknown>>): Record<string, Json> {
  const copy: Record<string, Json> = {};

  for (const key in value) {
    if (Object.hasOwn(value, key)) put(copy, key, walked(value[key]));
  }

  return copy;
}

function walked(value: unknown): Json {
  return unchecked.Check(value) ? value : null;
}

function known(plan: Plan, value: unknown): unknown {
  if (plan.form === "inert") return value;

  if (plan.form === "choice") {
    const member = select(plan, value);

    return member === null ? value : known(member, value);
  }

  if (Array.isArray(value)) {
    const { items } = plan;

    if (items === null) return value;
    const { kinds, reads } = items;
    const out: unknown[] = [];
    let changed = false;

    for (let index = 0; index < value.length; index += 1) {
      const item = value[index];
      const kind = readKind(item);
      const listed = kinds === null || kind === undefined || kinds.has(kind);
      const read = listed ? known(items.plan, item) : item;

      if (listed && reads(read)) {
        if (read !== item) changed = true;
        out.push(read);
        continue;
      }

      changed = true;
      const raw = rawPart(item);

      if (raw !== null && reads(raw)) out.push(raw);
    }

    return changed ? out : value;
  }

  const { properties } = plan;

  if (properties === null || !Guard.IsObjectNotArray(value)) return value;
  let copy: Record<string, unknown> | null = null;

  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const field = value[key];
    const property = properties.get(key);
    const next = property === undefined ? field : known(property, field);

    if (copy === null) {
      if (next === field) continue;
      copy = {};

      for (const prevKey in value) {
        if (prevKey === key) break;

        if (Object.hasOwn(value, prevKey)) copy[prevKey] = value[prevKey];
      }
    }

    copy[key] = next;
  }

  return copy ?? value;
}

function select(choice: Choice, value: unknown): Plan | null {
  const candidates = candidatesFor(choice, readKind(value));
  const only = candidates[0];

  if (candidates.length === 1 && only !== undefined) return only.plan;

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];

    if (candidate !== undefined && candidate.check(value)) return candidate.plan;
  }

  return null;
}

function candidatesFor(choice: Choice, kind: string | undefined): readonly Candidate[] {
  if (kind === undefined) return choice.members;

  return choice.kinded.get(kind) ?? choice.unkinded;
}

function resolve(
  start: Node,
  scope: Definitions,
): { readonly node: Node; readonly definitions: Definitions } | null {
  let node = start;
  let definitions = scope;

  for (;;) {
    const local = readNode(node.$defs);

    if (local !== null) {
      const merged: Record<string, Node> = Object.assign({}, definitions);

      for (const [key, entry] of Object.entries(local)) {
        const definition = readNode(entry);

        if (definition !== null) merged[key] = definition;
      }

      definitions = merged;
    }

    const ref = node.$ref;

    if (typeof ref !== "string") return { node, definitions };

    if (ref === "Json") return null;
    const target = definitions[ref];

    if (target === undefined) return null;
    node = target;
  }
}

function readKinds(
  start: Node,
  scope: Definitions,
  seen: Map<Node, ReadonlySet<string> | null>,
): ReadonlySet<string> | null {
  const resolved = resolve(start, scope);

  if (resolved === null) return null;
  const { node, definitions } = resolved;

  if (seen.has(node)) return seen.get(node) ?? null;
  seen.set(node, null);

  if (Guard.IsArray(node.anyOf)) {
    const sets = node.anyOf.map((member) => {
      const child = readNode(member);

      return child === null ? null : readKinds(child, definitions, seen);
    });

    const kinds = sets.every((set) => set !== null)
      ? new Set(sets.flatMap((set) => [...(set ?? [])]))
      : null;

    seen.set(node, kinds);

    return kinds;
  }

  const kind = readNode(readNode(node.properties)?.kind);

  if (kind === null) return null;

  const kinds =
    typeof kind.const === "string"
      ? new Set([kind.const])
      : Guard.IsArray(kind.enum) && kind.enum.every((entry) => typeof entry === "string")
        ? new Set(kind.enum)
        : null;

  seen.set(node, kinds);

  return kinds;
}

function accepts(start: Node, scope: Definitions): boolean {
  if (start.$ref === "Json") return true;
  const resolved = resolve(start, scope);

  if (resolved === null) return false;
  const { node, definitions } = resolved;

  if (node.type === "null") return true;

  return (
    Guard.IsArray(node.anyOf) &&
    node.anyOf.some((member) => {
      const child = readNode(member);

      return child !== null && accepts(child, definitions);
    })
  );
}

function readRest(node: Node): Node | null {
  const additional = readNode(node.additionalProperties);

  if (additional !== null) return additional;
  const patterns = readNode(node.patternProperties);

  if (patterns === null) return null;
  const [first] = Object.values(patterns);

  return readNode(first);
}

function toJson(value: unknown): Json | undefined {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;

  if (typeof value === "number") return Number.isFinite(value) ? value : null;

  if (typeof value !== "object") return undefined;

  return toJsonObject(value);
}

function toJsonObject(value: object): Json | undefined {
  if (value instanceof Uint8Array) return encodeBase64(value);

  if (Array.isArray(value)) return encodeItems(value, INERT);

  if (value instanceof Set) return encodeItems([...value], INERT);

  return encodeFields(value, null, INERT, []);
}

function put(record: Record<string, Json>, key: string, json: Json): void {
  if (key === "__proto__") {
    Object.defineProperty(record, key, {
      value: json,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else record[key] = json;
}

function readNode(value: unknown): Node | null {
  return Guard.IsObjectNotArray(value) ? value : null;
}

function readKind(value: unknown): string | undefined {
  const kind = Guard.IsObjectNotArray(value) ? value.kind : undefined;

  return typeof kind === "string" ? kind : undefined;
}

function pointer(path: Path): string {
  return path.length === 0 ? "the input" : `/${path.join("/")}`;
}
