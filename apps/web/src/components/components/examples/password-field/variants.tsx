import { PasswordField } from "@nyte-ai/ui/password-field";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <PasswordField variant="raised" placeholder="Password" aria-label="Raised password" />
      <PasswordField variant="lifted" placeholder="Password" aria-label="Lifted password" />
      <PasswordField variant="quiet" placeholder="Password" aria-label="Quiet password" />
      <PasswordField
        variant="code"
        autoComplete="off"
        toggleLabel="Show API key"
        placeholder="sk-ant-api03-..."
        aria-label="API key"
      />
      <PasswordField variant="ghost" placeholder="Password" aria-label="Ghost password" />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
