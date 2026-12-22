import { create, props } from "@stylexjs/stylex";
import type { KeyboardEvent, ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Toggle } from "@nyte-ai/ui/toggle";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type {
  BrowserDesign,
  BrowserDesignChange,
  BrowserDesignViews,
  BrowserEmulation,
} from "../../shared/browser-contract.ts";
import { BROWSER_DESIGN_VIEW_KEYS, NO_EMULATION } from "../../shared/browser-contract.ts";
import { DeviceMenu } from "./browser-device-menu.tsx";
import { describeEmulation } from "./browser-device.ts";

const VIEWS = {
  xray: { label: "X-ray", icon: "eye", title: "Outline every element" },
  rulers: {
    label: "Rulers",
    icon: "ruler",
    title: "Page pixels along the edges. Press a ruler to add a guide",
  },
  grid: { label: "Grid", icon: "canvas-grid", title: "Grid and flex tracks and gaps" },
  contrast: { label: "Contrast", icon: "circles", title: "Mark text below WCAG AA" },
  comment: { label: "Comment", icon: "bubble", title: "Write a comment on what you pick" },
} as const satisfies Record<
  keyof BrowserDesignViews,
  { readonly label: string; readonly icon: string; readonly title: string }
>;

const VIEW_KEYS = new Map(Object.entries(BROWSER_DESIGN_VIEW_KEYS));

/**
 * Design Mode's bar. A page keeps the screen and appearance it was given once Design Mode is off,
 * so the person can use it that way, and the bar stays to say so and to take them back.
 */
export function DesignBar({
  design: { on, views },
  emulation,
  onChange,
  onEmulate,
  onPointerDone,
}: {
  readonly design: BrowserDesign;
  readonly emulation: BrowserEmulation;
  readonly onChange: (change: BrowserDesignChange) => void;
  readonly onEmulate: (emulation: BrowserEmulation) => void;
  readonly onPointerDone: () => void;
}): ReactElement {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!on) return;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat;
    const view = event.shiftKey && plain ? VIEW_KEYS.get(event.code) : undefined;

    if (view !== undefined) onChange({ kind: "view", view, shown: !views[view] });
    else if (event.key === "Escape" && plain && !event.shiftKey) onChange({ kind: "off" });
    else return;

    event.preventDefault();
  };

  return (
    <div
      {...props(styles.bar, hairline.blockEnd)}
      onKeyDown={onKeyDown}
      onPointerUp={onPointerDone}
    >
      <Button
        iconOnly
        size="sm"
        icon="x"
        aria-label={on ? "Exit Design Mode" : "Reset Screen and Appearance"}
        onClick={() => (on ? onChange({ kind: "off" }) : onEmulate(NO_EMULATION))}
      />
      {on ? (
        <span {...props(text.sm, truncate, styles.hint)}>
          <b {...props(styles.verb)}>Click</b> an element or <b {...props(styles.verb)}>drag</b> an
          area to {views.comment ? "comment on it" : "add it to the chat"} · <Kbd keys={["↑"]} />{" "}
          for the parent · <Kbd keys={["Esc"]} /> to exit
        </span>
      ) : (
        <span {...props(text.sm, truncate, styles.hint)}>{describeEmulation(emulation)}</span>
      )}
      {(on ? Object.entries(BROWSER_DESIGN_VIEW_KEYS) : []).map(([code, view]) => (
        <Toggle
          key={view}
          size="sm"
          icon={VIEWS[view].icon}
          aria-keyshortcuts={`Shift+${code.slice("Key".length)}`}
          title={`${VIEWS[view].title} (⇧${code.slice("Key".length)})`}
          pressed={views[view]}
          onPressedChange={(shown) => onChange({ kind: "view", view, shown })}
        >
          {VIEWS[view].label}
        </Toggle>
      ))}
      <DeviceMenu emulation={emulation} onChange={onEmulate} />
    </div>
  );
}

const styles = create({
  bar: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
    paddingBlock: space.s1,
    paddingInline: space.s1_5,
  },
  hint: { flex: 1, minWidth: 0, color: role.contentSecondary },
  verb: { color: role.contentPrimary, fontWeight: type.weightMedium },
});
