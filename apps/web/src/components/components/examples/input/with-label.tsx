import { Input } from "@nyte-ai/ui/input";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { useId } from "react";

export function Component() {
  const id = useId();
  const hintId = useId();

  return (
    <div {...props(styles.field)}>
      <label htmlFor={id} {...props(text.base, styles.label)}>
        Workspace name
      </label>
      <Input id={id} placeholder="nyte-ai/nyte" aria-describedby={hintId} />
      <p id={hintId} {...props(text.sm, styles.hint)}>
        Shown in the sidebar and window title.
      </p>
    </div>
  );
}

const styles = create({
  field: { display: "grid", gap: space.s1_5, width: 320, maxWidth: "100%" },
  label: {
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
  },
  hint: {
    margin: 0,
    color: role.contentTertiary,
  },
});
