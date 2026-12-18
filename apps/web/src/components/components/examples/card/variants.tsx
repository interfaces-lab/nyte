import { Card } from "@nyte-ai/ui/card";
import { Grid } from "@nyte-ai/ui/grid";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

const VARIANTS = [
  { variant: "raised", label: "Raised" },
  { variant: "outline", label: "Outline" },
  { variant: "filled", label: "Filled" },
  { variant: "floating", label: "Floating" },
] as const;

export function Component() {
  return (
    <Grid minWidth={140} gap={3} xstyle={styles.root}>
      {VARIANTS.map(({ variant, label }) => (
        <Card key={variant} variant={variant} padding={3}>
          <span {...props(text.base, styles.label)}>{label}</span>
        </Card>
      ))}
    </Grid>
  );
}

const styles = create({
  root: { width: "100%", maxWidth: 640 },
  label: { color: role.contentPrimary },
});
