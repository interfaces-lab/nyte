import { create, when } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import * as tokens from "./stylex-import-handles.stylex.ts";
import {
  NARROW,
  PREVIEW_LINES,
  colors,
  gaps,
  inset,
  lineHeight,
  rhythm,
  ring,
  rowMarker,
  steps,
  wrappedConsts,
} from "./stylex-import-handles.stylex.ts";

const local = { section: "24px" };

export const styles = create({
  consts: { gap: gaps.section },
  vars: { color: colors.ink },
  wrappedHandle: { maxWidth: wrappedConsts.wide },
  marker: { color: { default: colors.ink, [when.ancestor(":hover", rowMarker)]: "blue" } },
  localObject: { gap: local.section },
  packageImport: { gap: space.s2 },
  localReexport: { gap: steps.tight },
  namespaceHandle: { gap: tokens.gaps.section },
  plainObject: { gap: rhythm.section },
  conditionalValue: { gap: { default: gaps.section, ":hover": rhythm.heading } },
  plainKey: { gap: { default: "1px", [NARROW]: "2px" } },
  templateValue: { maxHeight: `calc(1lh * ${PREVIEW_LINES})` },
  aliasedStyle: { outlineWidth: ring },
  reexportedObject: { paddingBlock: inset.block },
  functionExport: { lineHeight },
  namespaceValue: { gap: tokens.rhythm.section },
  dynamic: (size: number) => ({ width: size, gap: rhythm.heading }),
});
