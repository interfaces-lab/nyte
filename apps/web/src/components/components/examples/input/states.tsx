import { Input } from "@nyte-ai/ui/input";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { useId } from "react";

export function Component() {
  const errorId = useId();

  return (
    <div {...props(styles.stack)}>
      <Input placeholder="Default" aria-label="Default input" />
      <Input
        disabled
        placeholder="Disabled"
        defaultValue="Read-only branch"
        aria-label="Disabled input"
      />
      <div {...props(styles.field)}>
        <Input
          placeholder="https://api.nyte.sh"
          aria-label="Endpoint URL"
          state="invalid"
          aria-describedby={errorId}
          defaultValue="not-a-url"
        />
        <p id={errorId} {...props(text.sm, intent.danger, styles.error)}>
          Enter a complete URL, such as https://api.nyte.sh.
        </p>
      </div>
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
  field: { display: "grid", gap: space.s1 },
  error: {
    margin: 0,
    color: role.contentAccent,
  },
});
