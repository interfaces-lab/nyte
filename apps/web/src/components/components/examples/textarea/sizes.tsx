import { Textarea } from "@nyte-ai/ui/textarea";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <Textarea size="sm" placeholder="Small" aria-label="Small textarea" />
      <Textarea size="md" placeholder="Medium" aria-label="Medium textarea" />
      <Textarea size="lg" placeholder="Large" aria-label="Large textarea" />
      <Textarea size="xl" placeholder="Extra large" aria-label="Extra large textarea" />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
