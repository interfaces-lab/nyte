import { Slider } from "@nyte-ai/ui/slider";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Slider.Root defaultValue={40} thumbAlignment="edge" xstyle={styles.root}>
      <div {...props(styles.header)}>
        <Slider.Label>Intensity</Slider.Label>
        <Slider.Value />
      </div>
      <Slider.Control>
        <Slider.Track>
          <Slider.Indicator />
          <Slider.Thumb />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}

const styles = create({
  root: { display: "flex", flexDirection: "column", gap: 4, width: 240 },
  header: { display: "flex", alignItems: "baseline", justifyContent: "space-between" },
});
