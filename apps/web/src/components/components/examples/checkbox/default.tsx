import { CheckboxField } from "@nyte-ai/ui/checkbox";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <CheckboxField label="Stream tool output" />
      <CheckboxField defaultChecked label="Auto-approve read tools" />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s2 },
});
