import type { JSXElementConstructor } from "react";

export type ComponentDoc<Module = never> = [Module] extends [never]
  ? PublicDoc<Readonly<Record<string, PartDoc<never>>>> | InternalDoc
  : PublicDoc<Parts<Module>> | InternalDoc;

export interface PublicDoc<Components> {
  readonly status: "public";
  readonly title: string;
  readonly summary: string;
  readonly page?: string;
  /** Each `dont` line starts with "Don't". */
  readonly guidance: {
    readonly do: readonly string[];
    readonly dont: readonly string[];
  };
  readonly accessibility?: readonly string[];
  readonly components: Components;
}

export interface InternalDoc {
  readonly status: "internal";
  readonly title: string;
  readonly summary: string;
}

export interface PartDoc<Props> {
  readonly summary: string;
  readonly props?: [Props] extends [never]
    ? Readonly<Record<string, PropDoc>>
    : { readonly [Name in PropName<Props>]?: TypedPropDoc<Props, Name> };
}

export interface PropDoc {
  readonly description: string;
  readonly type?: string;
  readonly values?: Readonly<Record<string, string>>;
  readonly default?: string | number | boolean;
  readonly required?: true;
  readonly webOnly?: true;
}

type Component = JSXElementConstructor<never>;

type Parts<Module> = {
  readonly [Entry in Entries<Module> as Entry[0]]: PartDoc<PropsOf<Entry[1]>>;
};

type Entries<Module> = {
  [Name in keyof Module & string]: Name extends Capitalize<Name>
    ? Module[Name] extends { readonly Consumer: unknown }
      ? never
      : | (Module[Name] extends Component ? [Name, Module[Name]] : never)
        | Members<Name, Module[Name]>
    : never;
}[keyof Module & string];

type Members<Name extends string, Value> = Value extends readonly unknown[]
  ? never
  : {
      [Part in keyof Value & string]: Part extends Capitalize<Part>
        ? Value[Part] extends Component
          ? [`${Name}.${Part}`, Value[Part]]
          : never
        : never;
    }[keyof Value & string];

type PropsOf<Part> = Part extends JSXElementConstructor<infer Props> ? Props : never;

type PropName<Props> = Props extends unknown ? keyof Props & string : never;

type PropValue<Props, Name> = Props extends unknown
  ? Name extends keyof Props
    ? Exclude<Props[Name], undefined>
    : never
  : never;

type IsRequired<Props, Name> = Props extends unknown
  ? Name extends keyof Props
    ? Pick<Props, Name> extends Required<Pick<Props, Name>>
      ? true
      : false
    : false
  : never;

type TypedPropDoc<Props, Name> = Omit<PropDoc, "type" | "values" | "default" | "required"> &
  ValueDoc<PropValue<Props, Name>> &
  ([IsRequired<Props, Name>] extends [true]
    ? { readonly required: true }
    : { readonly required?: never });

type ValueDoc<Value> = [Value] extends [boolean]
  ? { readonly default?: boolean }
  : [Value] extends [string]
    ? string extends Value
      ? { readonly type: string; readonly default?: string }
      : | { readonly values: Readonly<Record<Value, string>>; readonly default?: Value }
        | { readonly type: string; readonly default?: Value }
    : [Value] extends [number]
      ? { readonly type: string; readonly default?: number }
      : { readonly type: string; readonly default?: Extract<Value, string | number | boolean> };

export function docMarkdown(doc: ComponentDoc, depth = 2): string {
  const heading = (level: number, title: string) => `${"#".repeat(depth + level)} ${title}`;
  const lines = [heading(0, doc.title), "", doc.summary, ""];

  if (doc.status === "internal") return lines.join("\n");

  lines.push(
    heading(1, "Usage"),
    "",
    ...[...doc.guidance.do, ...doc.guidance.dont].map((line) => `- ${line}`),
    "",
  );

  if (doc.accessibility) {
    lines.push(
      heading(1, "Accessibility"),
      "",
      ...doc.accessibility.map((line) => `- ${line}`),
      "",
    );
  }

  for (const [name, part] of Object.entries(doc.components)) {
    lines.push(heading(1, `\`${name}\``), "", part.summary, "");

    for (const [prop, about] of Object.entries(part.props ?? {})) {
      const facts = [`\`${propType(about)}\``];

      if (about.required) facts.push("required");
      if (about.default !== undefined) facts.push(`default \`${JSON.stringify(about.default)}\``);
      if (about.webOnly) facts.push("web only");
      lines.push(`- \`${prop}\` (${facts.join(", ")}): ${about.description}`);

      for (const [value, meaning] of Object.entries(about.values ?? {})) {
        lines.push(`  - \`"${value}"\`: ${meaning}`);
      }
    }

    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

export function propType(about: PropDoc): string {
  if (about.values) {
    return Object.keys(about.values)
      .map((value) => JSON.stringify(value))
      .join(" | ");
  }

  return about.type ?? "boolean";
}
