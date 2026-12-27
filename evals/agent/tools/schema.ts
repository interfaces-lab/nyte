/** The part of JSON Schema that env/tools.json uses. */
export interface Schema {
  readonly type?: string | readonly string[];
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, Schema | undefined>>;
  readonly additionalProperties?: boolean | Schema;
  readonly items?: Schema;
  readonly enum?: readonly unknown[];
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minimum?: number;
  readonly maximum?: number;
}

/** Says how a model's input breaks a tool's schema, or nothing when it fits. */
export function findMisfit(value: unknown, schema: Schema, at = "input"): string | undefined {
  const types = typeof schema.type === "string" ? [schema.type] : schema.type;
  if (types !== undefined && !types.some((type) => fitsType(value, type))) {
    return `${at} has to be ${types.join(" or ")}`;
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    return `${at} has to be one of ${schema.enum.join(", ")}`;
  }
  if (typeof value === "string") return findTextMisfit(value, schema, at);
  if (typeof value === "number") {
    if (value < (schema.minimum ?? value)) return `${at} is below ${schema.minimum}`;
    return value > (schema.maximum ?? value) ? `${at} is above ${schema.maximum}` : undefined;
  }
  if (Array.isArray(value)) return findListMisfit(value, schema, at);
  return typeof value === "object" && value !== null
    ? findObjectMisfit(value, schema, at)
    : undefined;
}

function fitsType(value: unknown, type: string): boolean {
  switch (type) {
    case "null":
      return value === null;
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "integer":
      return Number.isInteger(value);
    default:
      return typeof value === type;
  }
}

function findTextMisfit(value: string, schema: Schema, at: string): string | undefined {
  if (value.length < (schema.minLength ?? 0)) return `${at} is too short`;
  if (value.length > (schema.maxLength ?? value.length)) return `${at} is too long`;
  if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) {
    return `${at} has to match ${schema.pattern}`;
  }
  return undefined;
}

function findListMisfit(value: readonly unknown[], schema: Schema, at: string): string | undefined {
  if (value.length < (schema.minItems ?? 0)) return `${at} has too few items`;
  if (value.length > (schema.maxItems ?? value.length)) return `${at} has too many items`;
  const { items } = schema;
  if (items === undefined) return undefined;
  return value
    .map((item, index) => findMisfit(item, items, `${at}[${index}]`))
    .find((misfit) => misfit !== undefined);
}

function findObjectMisfit(value: object, schema: Schema, at: string): string | undefined {
  const { properties = {}, required = [], additionalProperties } = schema;
  const missing = required.find((name) => !Object.hasOwn(value, name));
  if (missing !== undefined) return `${at}.${missing} is missing`;
  return Object.entries(value)
    .map(([name, field]) => {
      const known = properties[name] ?? additionalProperties;
      if (known === false) return `${at} has no field ${name}`;
      return typeof known === "object" ? findMisfit(field, known, `${at}.${name}`) : undefined;
    })
    .find((misfit) => misfit !== undefined);
}
