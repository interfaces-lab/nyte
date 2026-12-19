import { PasswordField } from "@nyte-ai/ui/password-field";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { useId } from "react";

export function Component() {
  const errorId = useId();

  return (
    <div {...props(styles.stack)}>
      <PasswordField placeholder="Default" aria-label="Default password" />
      <PasswordField disabled defaultValue="hunter2" aria-label="Disabled password" />
      <div {...props(styles.field)}>
        <PasswordField
          variant="code"
          autoComplete="off"
          toggleLabel="Show API key"
          state="invalid"
          defaultValue="sk-ant-"
          aria-label="API key"
          aria-describedby={errorId}
        />
        <p id={errorId} {...props(intent.danger, styles.error)}>
          This key is too short. Copy the whole key from the console.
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
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
});
