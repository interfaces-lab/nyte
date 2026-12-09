import { Kbd } from "@nyte-ai/ui/kbd";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <div {...props(styles.row)}>
        <Kbd keys={["V"]} variant="keycap" size="md" />
        <Kbd keys={["Shift"]} variant="keycap" size="md" />
        <Kbd keys={["Enter"]} variant="keycap" size="md" />
        <Kbd keys={["Space"]} variant="keycap" size="md" />
      </div>
      <div {...props(styles.row)}>
        <Kbd keys={["⌘", "Backspace"]} variant="keycap" size="md" />
      </div>
    </div>
  );
}

const styles = create({
  stack: { display: "flex", flexDirection: "column", gap: space.s2 },
  row: { display: "flex", alignItems: "center", gap: space.s2 },
});
