import { Link } from "@nyte-ai/ui/link";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { Link as RouterLink } from "@tanstack/react-router";

export function Component() {
  return (
    <p {...props(text.base, styles.lead)}>
      This page moved or never existed.{" "}
      <Link render={<RouterLink to="/design/$" />}>Back to the design system</Link>
    </p>
  );
}

const styles = create({ lead: { color: role.contentSecondary } });
