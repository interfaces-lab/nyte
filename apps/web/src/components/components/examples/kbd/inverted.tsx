import { Kbd } from "@nyte-ai/ui/kbd";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.bar)}>
      <Kbd keys={["K"]} variant="keycap" size="sm" inverted />
      <Kbd keys={["K"]} variant="keycap" size="md" inverted />
      <Kbd keys={["⌘", "K"]} inverted />
    </div>
  );
}

const styles = create({
  bar: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s2,
    paddingBlock: space.s1_5,
    paddingInline: space.s2,
    borderRadius: radius.control,
    backgroundColor: role.bgInteractiveStrong,
  },
});
