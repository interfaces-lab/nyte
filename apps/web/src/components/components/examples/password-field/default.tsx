import { PasswordField } from "@nyte-ai/ui/password-field";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { useId } from "react";

export function Component() {
  const id = useId();

  return (
    <form {...props(styles.field)} onSubmit={(event) => event.preventDefault()}>
      <label htmlFor={id} {...props(text.base, styles.label)}>
        Password
      </label>
      <PasswordField id={id} defaultValue="correct horse battery staple" />
    </form>
  );
}

const styles = create({
  field: { display: "grid", gap: space.s1_5, width: 320, maxWidth: "100%" },
  label: {
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
  },
});
