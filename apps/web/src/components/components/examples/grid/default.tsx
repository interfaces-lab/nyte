import { Grid } from "@nyte-ai/ui/grid";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

const figures = [
  { label: "Requests", value: "12,480" },
  { label: "Errors", value: "37" },
  { label: "Median latency", value: "184 ms" },
  { label: "Cache hits", value: "91%" },
];

export function Component() {
  return (
    <Grid minWidth={120} gap={3} xstyle={styles.root}>
      {figures.map((figure) => (
        <div key={figure.label} {...props(hairline.ring, styles.figure)}>
          <span {...props(text.sm, styles.label)}>{figure.label}</span>
          <span {...props(text.lg, styles.value)}>{figure.value}</span>
        </div>
      ))}
    </Grid>
  );
}

const styles = create({
  root: { width: "100%", maxWidth: 560 },
  figure: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    padding: space.s3,
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
  },
  label: { color: role.contentSecondary },
  value: { color: role.contentPrimary, fontWeight: type.weightSemibold },
});
