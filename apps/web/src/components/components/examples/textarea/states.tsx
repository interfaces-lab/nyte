import { Textarea } from "@nyte-ai/ui/textarea";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <Textarea placeholder="Default" aria-label="Default textarea" />
      <Textarea
        disabled
        placeholder="Disabled"
        defaultValue="Locked by workspace policy."
        aria-label="Disabled textarea"
      />
      <Textarea
        aria-invalid
        placeholder="Invalid"
        defaultValue="Unexpected token at line 1"
        aria-label="Invalid textarea"
      />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
