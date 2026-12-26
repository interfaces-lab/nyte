import { Popover } from "@nyte-ai/ui/popover";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { HrefLink } from "~/components/site/href-link";
import { useState } from "react";
import { products } from "~/lib/products";

const styles = create({
  popup: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    width: 300,
    padding: space.s2,
  },
  item: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    paddingInline: space.s3,
    paddingBlock: space.s2_5,
    borderRadius: radius.card,
    color: role.contentPrimary,
    textDecoration: "none",
    outline: "none",
    backgroundColor: {
      default: "transparent",
      ":hover": { [media.hover]: role.fillTertiary },
      ":focus-visible": role.fillTertiary,
    },
  },
  title: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    fontWeight: type.weightMedium,
  },
  description: {
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    color: role.contentSecondary,
  },
  soon: {
    paddingInline: space.s1_5,
    paddingBlock: space.px,
    borderRadius: radius.pill,
    backgroundColor: role.bgMuted,
    color: role.contentTertiary,
    fontSize: type.fontXs,
    lineHeight: type.leadingXs,
    fontWeight: type.weightRegular,
  },
});

export function ProductMenu({ triggerClass }: { triggerClass: string }) {
  const [open, setOpen] = useState(false);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        openOnHover
        delay={80}
        closeDelay={300}
        className={`${triggerClass} cursor-pointer data-popup-open:bg-current/10`}
      >
        Product
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={8}>
          <Popover.Popup aria-label="Product" xstyle={styles.popup}>
            {products.map((product) => (
              <HrefLink
                key={product.title}
                href={product.href}
                onClick={() => setOpen(false)}
                {...props(styles.item)}
              >
                <span {...props(styles.title)}>
                  {product.title}
                  {product.soon ? <span {...props(styles.soon)}>Soon</span> : null}
                </span>
                <span {...props(styles.description)}>{product.description}</span>
              </HrefLink>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
