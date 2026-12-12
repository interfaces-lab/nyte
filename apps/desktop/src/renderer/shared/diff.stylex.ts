import { create } from "@stylexjs/stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { diffView } from "../theme/schema.stylex.ts";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";

export const diffStyles = create({
  surface: {
    boxSizing: "border-box",
    minWidth: 0,
    overflow: "clip",
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
  },
  inline: {
    marginTop: space.s1,
    marginBottom: space.s0_5,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
  },
  card: { borderRadius: 0 },
  body: { minWidth: 0, overflow: "auto", maxHeight: diffView.previewMaxHeight },
  patch: {
    display: "block",
    width: "100%",
    minWidth: 0,
    maxWidth: "100%",
    "--diffs-light-bg": "transparent",
    "--diffs-dark-bg": "transparent",
    "--diffs-light": role.contentPrimary,
    "--diffs-dark": role.contentPrimary,
    "--diffs-bg-buffer-override": role.bgBase,
    "--diffs-bg-context-override": role.bgBase,
    "--diffs-bg-context-gutter-override": role.bgBase,
    "--diffs-bg-separator-override": role.bgMutedTranslucent,
    "--diffs-fg-number-override": role.contentTertiary,
    "--diffs-bg-selection-override": role.fillSecondary,
    "--diffs-gap-style": "none",
    "--diffs-gap-block": "0px",
    "--diffs-min-number-column-width": "calc(4ch + 8px)",
    "--diffs-font-family": type.fontMono,
    "--diffs-header-font-family": type.fontSans,
    "--diffs-font-size": type.fontCode,
    "--diffs-line-height": diffView.lineHeight,
    "--diffs-tab-size": 4,
  },
});
