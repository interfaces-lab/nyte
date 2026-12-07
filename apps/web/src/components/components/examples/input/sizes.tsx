import { Input } from "@nyte-ai/ui/input";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <Input size="sm" placeholder="Small" aria-label="Small input" />
      <Input size="md" placeholder="Medium" aria-label="Medium input" />
      <Input size="lg" placeholder="Large" aria-label="Large input" />
      <Input size="xl" placeholder="Extra large" aria-label="Extra large input" />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
