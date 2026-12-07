import { CheckboxField } from "@nyte-ai/ui/checkbox";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <CheckboxField disabled label="Disabled" />
      <CheckboxField checked disabled label="Disabled checked" />
      <CheckboxField disabled indeterminate label="Disabled indeterminate" />
      <CheckboxField attention label="Needs review" />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s2 },
});
