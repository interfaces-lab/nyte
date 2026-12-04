import type { ReactNode } from "react";
import { Pressable, useWindowDimensions } from "react-native";
import { Link } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { iconSizes, opacities, sizes, space, textStyles, tokens } from "./theme.ts";

const ACCESSIBILITY_FONT_SCALE = 1.6;

const LANES = {
  list: { inset: space.gutter, slot: sizes.glyphSlot, separated: true },
  sheet: { inset: space.sheet, slot: 24, separated: true },
  menu: { inset: space.gutter, slot: 20, separated: false },
  plain: { inset: space.gutter, slot: 0, separated: true },
} as const;

/** Minimum row heights; content taller than these grows the row. */
export const rowHeights = {
  compact: 44,
  single: 52,
  detail: 56,
  double: 60,
  tall: 68,
} as const;

export interface RowProps {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Short text on the title line, such as a time; it moves under the text at accessibility sizes. */
  meta?: ReactNode;
  /** The row's end: a `Disclosure`, a `Checkmark`, a loader. */
  trailing?: ReactNode;
  /**
   * Where the content sits: `list` leads with a glyph in the 28pt slot at the screen gutter,
   * `sheet` with a 24pt slot at the sheet inset, `menu` with a 20pt slot and no hairline, and
   * `plain` has no slot.
   */
  lane?: keyof typeof LANES;
  height?: keyof typeof rowHeights;
  /** Whether a hairline follows the row. Leave it off the last row of a group. */
  separator?: boolean;
  disabled?: boolean;
  busy?: boolean;
  expanded?: boolean;
  accessibilityLabel?: string;
  /** A `Link.Menu` the row opens on a long press. Only a row with an `href` shows it. */
  menu?: ReactNode;
}

/** Where the row goes when pressed: a route, an action, or nowhere. */
export type RowTarget = { href: Href; onPress?: never } | { href?: never; onPress?: () => void };

/** One line in a long or live list. Short fixed groups use a SwiftUI `Form` instead. */
export function Row(props: RowProps & RowTarget) {
  const disabled = props.disabled === true;
  const busy = props.busy === true;
  const accessibilityState = { disabled, busy, expanded: props.expanded };
  const href = props.href;
  const onPress = props.onPress;

  if (href !== undefined) {
    const link = (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={accessibilityState}
      >
        {({ pressed }) => <RowBody {...props} pressed={pressed} />}
      </Pressable>
    );

    const blockWhileUnusable = (event: { preventDefault(): void }) => {
      if (disabled || busy) event.preventDefault();
    };

    if (props.menu === undefined) {
      return (
        <Link href={href} asChild onPress={blockWhileUnusable}>
          {link}
        </Link>
      );
    }

    return (
      <Link href={href} asChild onPress={blockWhileUnusable}>
        <Link.Trigger>{link}</Link.Trigger>
        {props.menu}
      </Link>
    );
  }

  if (onPress !== undefined) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={accessibilityState}
        disabled={disabled}
        onPress={() => {
          if (!busy) onPress();
        }}
      >
        {({ pressed }) => <RowBody {...props} pressed={pressed} />}
      </Pressable>
    );
  }

  return <RowBody {...props} pressed={false} />;
}

/** A row's trailing chevron: pressing it opens another page. */
export function Disclosure() {
  return (
    <html.div style={styles.trailing} aria-hidden>
      <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
    </html.div>
  );
}

/** A row's trailing checkmark in a single choice. An unchecked row keeps the space empty. */
export function Checkmark({ checked }: { checked: boolean }) {
  return (
    <html.div style={styles.check} aria-hidden>
      {checked ? <Glyph name="checkmark" size="check" tone="link" /> : null}
    </html.div>
  );
}

function RowBody(props: RowProps & { pressed: boolean }) {
  const lane = LANES[props.lane ?? "list"];
  const accessibleType = useWindowDimensions().fontScale >= ACCESSIBILITY_FONT_SCALE;
  const metaBelow = accessibleType && props.meta !== undefined;
  const separated = lane.separated && props.separator !== false;

  const title =
    typeof props.title === "string" ? (
      <html.span style={[textStyles.rowLabel, styles.clamp]}>{props.title}</html.span>
    ) : (
      props.title
    );

  const subtitle =
    typeof props.subtitle === "string" ? (
      <html.span style={[textStyles.meta, styles.clamp]}>{props.subtitle}</html.span>
    ) : (
      props.subtitle
    );

  return (
    <html.div
      style={[
        styles.row,
        styles.inset(lane.inset),
        props.pressed && styles.pressed,
        props.disabled === true && styles.disabled,
      ]}
    >
      {lane.slot === 0 ? null : <html.div style={styles.slot(lane.slot)}>{props.leading}</html.div>}
      <html.div
        style={[
          styles.body,
          styles.endInset(lane.inset),
          heights[props.height ?? "single"],
          separated && styles.hairline,
        ]}
      >
        <html.div style={styles.text}>
          <html.div style={styles.titleLine}>
            <html.div style={styles.title}>{title}</html.div>
            {metaBelow ? null : props.meta}
          </html.div>
          {subtitle}
          {metaBelow ? props.meta : null}
        </html.div>
        {props.trailing}
      </html.div>
    </html.div>
  );
}

const styles = css.create({
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "stretch",
    alignSelf: "stretch",
    gap: space.slot,
    backgroundColor: "transparent",
    textDecoration: "none",
  },
  inset: (inset: number) => ({ paddingInlineStart: inset }),
  endInset: (inset: number) => ({ paddingInlineEnd: inset }),
  pressed: { backgroundColor: tokens.translucentCard },
  disabled: { opacity: opacities.disabled },
  slot: (width: number) => ({
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    flexShrink: 0,
    width,
    minHeight: width,
  }),
  body: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: space.control,
    paddingBlock: space.control,
  },
  hairline: {
    borderBottomWidth: sizes.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.divider,
  },
  text: { display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0 },
  titleLine: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minWidth: 0,
  },
  title: { display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0 },
  clamp: { lineClamp: 1, textAlign: "start" },
  trailing: { display: "flex", alignItems: "center", flexShrink: 0 },
  check: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: iconSizes.check,
  },
});

const heights = css.create({
  compact: { minHeight: rowHeights.compact },
  single: { minHeight: rowHeights.single },
  detail: { minHeight: rowHeights.detail },
  double: { minHeight: rowHeights.double },
  tall: { minHeight: rowHeights.tall },
});
