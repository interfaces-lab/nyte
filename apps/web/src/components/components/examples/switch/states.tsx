import { Switch } from "@nyte-ai/ui/switch";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.row)}>
      <Switch label="Disabled off" disabled />
      <Switch label="Disabled on" defaultChecked disabled />
    </div>
  );
}

const styles = create({
  row: { display: "flex", alignItems: "center", gap: space.s4 },
});
