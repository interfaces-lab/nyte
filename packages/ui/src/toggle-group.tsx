import { media, radius, space } from "./styles/schema.stylex.ts";
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import { create, props } from "@stylexjs/stylex";
import { createContext } from "react";
import type { ReactElement } from "react";

import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import type { Restyle } from "./styles/contracts.ts";
import { motion, role } from "./styles/vars.stylex.ts";

const styles = create({
  group: {
    position: "relative",
    display: "inline-flex",
    flexDirection: { default: "row", '[data-orientation="vertical"]': "column" },
    alignItems: "center",
    gap: space.px,
    padding: space.s0_5,
    borderRadius: radius.control,
  },
  indicator: {
    position: "absolute",
    top: 0,
    // oxlint-disable-next-line nyte-design/logical-properties -- offsetLeft is measured from the group's left edge in every direction
    left: 0,
    width: "var(--_toggle-w)",
    height: "var(--_toggle-h)",
    translate: "var(--_toggle-x) var(--_toggle-y)",
    borderRadius: `calc(${radius.control} - ${space.s0_5})`,
    backgroundColor: role.fillSecondary,
    pointerEvents: "none",
    display: { default: null, [media.forcedColors]: "none" },
    opacity: { default: 0, "[data-shown]": 1 },
    transitionProperty: {
      default: "opacity",
      "[data-sliding]": "opacity, translate, width, height",
    },
    transitionDuration: {
      default: motion.durationSlow,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
});

/** Whether a toggle group takes one choice or several. */
export type ToggleGroupMode = "single" | "multiple";

/** Tells a `Toggle` that it sits in a group, and in which mode. It is `null` outside a group. */
export const ToggleGroupContext = createContext<ToggleGroupMode | null>(null);

function followPressed(indicator: HTMLSpanElement): () => void {
  const group = indicator.parentElement;

  if (group === null) return () => undefined;

  let frame = 0;

  const place = () => {
    const pressed = group.querySelector('[aria-pressed="true"]');

    if (!(pressed instanceof HTMLElement)) {
      cancelAnimationFrame(frame);
      indicator.removeAttribute("data-shown");
      indicator.removeAttribute("data-sliding");
      return;
    }

    let x = 0;
    let y = 0;
    for (let node: Element | null = pressed; node instanceof HTMLElement && node !== group;) {
      x += node.offsetLeft;
      y += node.offsetTop;
      node = node.offsetParent;
    }

    indicator.style.setProperty("--_toggle-x", `${String(x)}px`);
    indicator.style.setProperty("--_toggle-y", `${String(y)}px`);
    indicator.style.setProperty("--_toggle-w", `${String(pressed.offsetWidth)}px`);
    indicator.style.setProperty("--_toggle-h", `${String(pressed.offsetHeight)}px`);

    if (indicator.hasAttribute("data-shown")) return;

    indicator.setAttribute("data-shown", "");
    frame = requestAnimationFrame(() => indicator.setAttribute("data-sliding", ""));
  };

  place();

  const mutations = new MutationObserver(place);
  mutations.observe(group, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-pressed"],
  });
  const resizes = new ResizeObserver(place);
  resizes.observe(group);

  return () => {
    cancelAnimationFrame(frame);
    mutations.disconnect();
    resizes.disconnect();
  };
}

/** A set of toggles in one frame. With one choice at a time, a fill slides to the pressed one. */
export function ToggleGroup<Value extends string>({
  multiple = false,
  xstyle,
  className,
  style,
  children,
  ...rest
}: StyledProps<ToggleGroupPrimitive.Props<Value>, Restyle<"ToggleGroup">>): ReactElement {
  return (
    <ToggleGroupPrimitive
      multiple={multiple}
      {...rest}
      {...mergeStyleProps(props(styles.group, hairline.ring, xstyle), className, style)}
    >
      {!multiple && (
        <span
          aria-hidden="true"
          data-slot="toggle-group-indicator"
          ref={followPressed}
          {...props(styles.indicator)}
        />
      )}
      <ToggleGroupContext value={multiple ? "multiple" : "single"}>{children}</ToggleGroupContext>
    </ToggleGroupPrimitive>
  );
}
