import { PasswordField } from "@nyte-ai/ui/password-field";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <PasswordField size="sm" placeholder="Small" aria-label="Small password" />
      <PasswordField size="md" placeholder="Medium" aria-label="Medium password" />
      <PasswordField size="lg" placeholder="Large" aria-label="Large password" />
      <PasswordField size="xl" placeholder="Extra large" aria-label="Extra large password" />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
