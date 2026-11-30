import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { surfaceTheme } from "../surface-theme.ts";
import { glyph, radius } from "../styles/schema.stylex.ts";
import { role, type } from "../styles/vars.stylex.ts";

type Family = "callable" | "type" | "value" | "container" | "literal";

const KINDS = {
  function: ["ƒ", "callable"],
  method: ["m", "callable"],
  constructor: ["n", "callable"],
  operator: ["±", "callable"],
  event: ["!", "callable"],
  class: ["C", "type"],
  interface: ["I", "type"],
  struct: ["S", "type"],
  enum: ["E", "type"],
  type: ["T", "type"],
  typeParameter: ["τ", "type"],
  variable: ["v", "value"],
  constant: ["k", "value"],
  field: ["f", "value"],
  property: ["p", "value"],
  enumMember: ["e", "value"],
  value: ["=", "value"],
  unit: ["u", "value"],
  module: ["M", "container"],
  namespace: ["N", "container"],
  package: ["P", "container"],
  file: ["F", "container"],
  folder: ["/", "container"],
  reference: ["r", "container"],
  heading: ["H", "container"],
  string: ['"', "literal"],
  number: ["#", "literal"],
  boolean: ["b", "literal"],
  array: ["[", "literal"],
  object: ["{", "literal"],
  key: [":", "literal"],
  null: ["∅", "literal"],
  keyword: ["K", "literal"],
  snippet: ["s", "literal"],
  text: ["a", "literal"],
  color: ["c", "literal"],
} as const satisfies Record<string, readonly [string, Family]>;

export type SymbolKindName = keyof typeof KINDS;

const SCOPES = {
  callable: surfaceTheme.purple,
  type: surfaceTheme.orange,
  value: surfaceTheme.blue,
  container: surfaceTheme.teal,
  literal: undefined,
} as const satisfies Record<Family, unknown>;

const styles = create({
  glyph: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: glyph.md,
    height: glyph.md,
    borderRadius: radius.indicator,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    fontSize: type.fontXs,
    fontWeight: type.weightMedium,
    lineHeight: 1,
  },
  hued: { color: role.contentAccent },
});

/** A symbol's kind as one letter on a tint shared by its family: callables, types, values, containers and literals. */
export function SymbolKindGlyph({ kind }: { readonly kind: SymbolKindName }): ReactElement {
  const [letter, family] = KINDS[kind];
  const scope = SCOPES[family];

  return (
    <span aria-hidden="true" {...props(scope, styles.glyph, scope !== undefined && styles.hued)}>
      {letter}
    </span>
  );
}
