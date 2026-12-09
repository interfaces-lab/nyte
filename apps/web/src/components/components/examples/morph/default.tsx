import { Button } from "@nyte-ai/ui/button";
import { Morph } from "@nyte-ai/ui/morph";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

export function Component() {
  const [open, setOpen] = useState(false);

  return (
    <Morph.Root open={open} onOpenChange={setOpen}>
      <Morph.Trigger xstyle={[styles.trigger, focus.ring]}>Inspect attachment</Morph.Trigger>
      <Morph.Portal>
        <Morph.Backdrop />
        <Morph.Popup xstyle={styles.popup}>
          <Morph.Title xstyle={styles.title}>Session snapshot</Morph.Title>
          <Morph.Description xstyle={styles.description}>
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
    borderRadius: 8,
    backgroundColor: role.bgElevated,
    backgroundImage: {
      default: "none",
      ":hover": { [media.hover]: role.layerHover },
      ":active": role.layerPressed,
    },
    boxShadow: `inset 0 0 0 1px ${role.strokePrimary}, ${shadow.shadowSm}`,
    color: role.contentPrimary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    cursor: "pointer",
  },
  popup: {
    width: 320,
    padding: space.s5,
    borderRadius: 12,
    backgroundColor: role.bgElevated,
    boxShadow: shadow.shadowXl,
  },
  title: {
    margin: 0,
    fontSize: type.fontLg,
    lineHeight: type.leadingLg,
    fontWeight: type.weightSemibold,
  },
  description: {
    marginTop: space.s2,
    marginBottom: space.s4,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  actions: { display: "flex", justifyContent: "flex-end" },
});
