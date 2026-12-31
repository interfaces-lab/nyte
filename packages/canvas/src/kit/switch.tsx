import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Switch as SwitchControl } from "@nyte-ai/ui/switch";
import { text } from "@nyte-ai/ui/styles/text.stylex";

const styles = create({
  row: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    color: role.contentSecondary,
    whiteSpace: "nowrap",
  },
});

export function Switch({ label, ...rest }: ComponentProps<typeof SwitchControl>): ReactElement {
  return (
    <label {...props(text.sm, styles.row)}>
      <SwitchControl label={label} {...rest} />
      {label}
    </label>
  );
}
