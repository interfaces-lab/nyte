import { Link } from "@nyte-ai/ui/link";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <p {...props(text.base, styles.lead)}>
      Enter this code on{" "}
      <Link href="https://github.com/login/device" target="_blank" rel="noreferrer">
        github.com/login/device
      </Link>{" "}
      to finish signing in.
    </p>
  );
}

const styles = create({ lead: { maxWidth: 360, color: role.contentSecondary } });
