import { Button } from "@nyte-ai/ui/button";
import { Popover } from "@nyte-ai/ui/popover";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create } from "@stylexjs/stylex";

const SIDES = [
  { label: "Top", side: "top" },
  { label: "Bottom", side: "bottom" },
  { label: "Left", side: "left" },
  { label: "Right", side: "right" },
] as const;

export function Component() {
  return (
    <>
      {SIDES.map(({ label, side }) => (
        <Popover.Root key={side}>
          <Popover.Trigger render={<Button variant="outline">{label}</Button>} />
          <Popover.Portal>
            <Popover.Positioner side={side} sideOffset={6}>
              <Popover.Popup xstyle={styles.popup}>{`Popover on ${side}`}</Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      ))}
    </>
  );
}

const styles = create({
  popup: { paddingBlock: space.s2, paddingInline: space.s3 },
});
