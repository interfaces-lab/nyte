import { Icon } from "@nyte-ai/ui/icon";
import { Marker, MarkerContent, MarkerIcon } from "@nyte-ai/ui/marker";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Marker role="status" {...props(styles.root)}>
      <MarkerIcon {...props(styles.icon)}>
        <Icon name="clock" size="xs" />
      </MarkerIcon>
      <MarkerContent>Waiting for input</MarkerContent>
    </Marker>
  );
}

const styles = create({
  root: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    color: role.contentSecondary,
  },
  icon: { display: "inline-flex" },
});
