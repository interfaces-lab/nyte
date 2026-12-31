import { media } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create } from "@stylexjs/stylex";

export const tabStripStyles = create({
  tabActive: {
    borderColor: role.strokeQuaternary,
    backgroundColor: {
      default: role.fillSecondary,
      ":hover": { [media.hover]: role.fillSecondary },
    },
    color: role.contentPrimary,
  },
  control: { display: "inline-flex", flexShrink: 0, WebkitAppRegion: "no-drag" },
});
