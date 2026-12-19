import type { JSXElementConstructor } from "react";

/**
 * Describes one entry of `@nyte-ai/ui`: what it is for, how to use it well,
 * and what each prop does. Every component entry has a doc file beside its
 * source, named `<entry>.doc.ts`. The design site, `llms.txt` and the agent
 * skill all read from these files, so the guidance is written once.
 *
 * Pass the entry's module type to have its component and prop names checked:
 *
 * ```ts
 * export const doc: ComponentDoc<typeof import("./button.tsx")> = { ... };
 * ```
 *
 * A public doc must describe every component the module exports, and each
 * prop it describes must exist, with its values and default checked against
 * the prop's type. Without a module type, `ComponentDoc` is the shape readers
 * get, with every name a plain string.
 */
export type ComponentDoc<Module = never> = [Module] extends [never]
  ? PublicDoc<Readonly<Record<string, PartDoc<never>>>> | InternalDoc
  : PublicDoc<Parts<Module>> | InternalDoc;

/** An entry outside apps can use. It gets a design site page and a skill page. */
export interface PublicDoc<Components> {
  readonly status: "public";
  /** The entry's name in sentence case, such as "Toggle group". */
  readonly title: string;
  /** What the entry is for and when to reach for it, in a sentence or two. */
  readonly summary: string;
  /** The design site page that shows it, when that isn't the page named after the entry. */
  readonly page?: string;
  /** Advice on using it well. Each `dont` line starts with "Don't". */
  readonly guidance: {
    readonly do: readonly string[];
    readonly dont: readonly string[];
  };
  /** What the component does for assistive technology, and what callers still have to add. */
  readonly accessibility?: readonly string[];
  /** One doc per exported component, keyed by its name, such as `Dialog.Popup`. */
  readonly components: Components;
}

/** A part of Nyte's own apps, such as the chat transcript. It ships, but isn't supported outside Nyte. */
export interface InternalDoc {
  readonly status: "internal";
  /** The entry's name in sentence case. */
  readonly title: string;
  /** What the entry is, and which part of Nyte it belongs to. */
  readonly summary: string;
}

/** One exported component, such as `Button` or `Dialog.Popup`. */
export interface PartDoc<Props> {
  /** What the component renders and how it fits with the entry's other parts. */
  readonly summary: string;
  /** The props Nyte adds. Props passed through to Base UI or the DOM are left out. */
  readonly props?: [Props] extends [never]
    ? Readonly<Record<string, PropDoc>>
    : { readonly [Name in PropName<Props>]?: TypedPropDoc<Props, Name> };
}

/** One prop as readers see it. */
export interface PropDoc {
  /** What the prop does, in a sentence or two. */
  readonly description: string;
  /** The prop's type, written as TypeScript. Left out for booleans and for props with `values`. */
  readonly type?: string;
  /**
   * Each value of a string union, with what it means. A typed doc that lists
   * values must list all of them. Name the type in `type` instead only for a
   * union too long to list, such as `IconName`.
   */
  readonly values?: Readonly<Record<string, string>>;
  /** The value the component uses when the prop is left out. */
  readonly default?: string | number | boolean;
  /** The prop has to be passed. */
  readonly required?: true;
  /** The prop only works in a browser, so the iOS components don't take it. */
  readonly webOnly?: true;
}

type Component = JSXElementConstructor<never>;

type Parts<Module> = {
  readonly [Entry in Entries<Module> as Entry[0]]: PartDoc<PropsOf<Entry[1]>>;
};

/**
 * The components a module exports, leaving out React contexts. A member of a
 * namespace like `Dialog`, or a part attached to a component like `Row`, is
 * named `Dialog.Popup`.
 */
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

/**
 * A doc as Markdown, for `llms.txt` and the agent skill. `depth` is the
 * heading level of its title.
 */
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

/** A prop's type as TypeScript, with a union of values spelled out. */
export function propType(about: PropDoc): string {
  if (about.values) {
    return Object.keys(about.values)
      .map((value) => JSON.stringify(value))
      .join(" | ");
  }

  return about.type ?? "boolean";
}
