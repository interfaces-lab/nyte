import { Button } from "@nyte-ai/ui/button";
import { Morph } from "@nyte-ai/ui/morph";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

export function Component() {
  const [open, setOpen] = useState(false);

  return (
    <Morph.Root open={open} onOpenChange={setOpen}>
      <Morph.Trigger xstyle={[text.base, styles.trigger, focus.ring]}>
        Inspect attachment
      </Morph.Trigger>
      <Morph.Portal>
        <Morph.Backdrop />
        <Morph.Popup xstyle={styles.popup}>
          <Morph.Title xstyle={[text.lg, styles.title]}>Session snapshot</Morph.Title>
          <Morph.Description xstyle={[text.base, styles.description]}>
            Expanded from its trigger with a shared layout transition.
          </Morph.Description>
          <div {...props(styles.actions)}>
            <Morph.Close render={<Button variant="outline">Close</Button>} />
          </div>
        </Morph.Popup>
      </Morph.Portal>
    </Morph.Root>
  );
}

const styles = create({
  trigger: {
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
    borderStyle: "none",
    borderRadius: radius.control,
    backgroundColor: role.bgElevated,
    backgroundImage: {
      default: "none",
      ":hover": { [media.hover]: role.layerHover },
      ":active": role.layerPressed,
    },
    boxShadow: `inset 0 0 0 1px ${role.strokePrimary}, ${shadow.shadowSm}`,
    color: role.contentPrimary,
    cursor: "pointer",
  },
  popup: {
    width: 320,
    padding: space.s5,
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
    boxShadow: shadow.shadowXl,
  },
  title: {
    margin: 0,
    fontWeight: type.weightSemibold,
  },
  description: {
    marginTop: space.s2,
    marginBottom: space.s4,
    color: role.contentSecondary,
  },
  actions: { display: "flex", justifyContent: "flex-end" },
});
