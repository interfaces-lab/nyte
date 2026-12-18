import type { ReactNode } from "react";
import { Keyboard, Pressable, useWindowDimensions } from "react-native";
import { Link } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { opacities, sizes, space, textStyles, tokens } from "./theme.ts";
import { Text } from "@nyte-ai/ui/text";

/** The font scale where Dynamic Type's accessibility sizes start, and a row may take more lines. */
export const ACCESSIBILITY_FONT_SCALE = 1.6;

const LANES = {
  text: { slot: 0, separated: false },
  list: { slot: sizes.glyphSlot, separated: true },
  menu: { slot: 20, separated: false },
  circle: { slot: sizes.target, separated: false },
} as const;

/** Minimum row heights; content taller than these grows the row. */
export const rowHeights = {
  compact: 44,
  single: 52,
  detail: 56,
  double: 60,
  /** A chat in a card: a 15pt title over a 13pt status line. */
  chat: 64,
  tall: 68,
} as const;

/**
 * A row's props, named after NDS's `Row` and its parts: `leading`, `label`, `description` and
 * `meta` hold what `Row.Leading`, `Row.Label`, `Row.Description` and `Row.Meta` hold on the web,
 * `size` is its least height and `onClick` its main action.
 */
export interface RowProps {
  leading?: ReactNode;
  label: ReactNode;
  description?: ReactNode;
  /** Short text on the title line, such as a time; it moves under the text at accessibility sizes. */
  meta?: ReactNode;
  /** The row's end: a `Disclosure` or a loader. */
  trailing?: ReactNode;
  /**
   * Where the content sits: `list` leads with a glyph in the 28pt slot, `menu` with a 20pt slot and
   * no hairline, and `circle` with a 44pt slot, for a glyph on a filled circle, and no hairline.
   * `text` omits the leading glyph column.
   */
  lane?: keyof typeof LANES;
  /**
   * The least height of the row's content, inside its padding. `line` is one line in a floating
   * menu, where the whole row, its padding included, is `rowHeights.single` tall.
   */
  size?: keyof typeof heights;
  /** Horizontal edge padding: `"screen"` (16pt) or `"composer"` (24pt). */
  inset?: "screen" | "composer";
  /** Vertical placement of the leading glyph slot (`"top"` aligns with the title line on multi-line rows). */
  align?: "center" | "top";
  /** Whether a hairline follows the row. Leave it off the last row of a group. */
  separator?: boolean;
  disabled?: boolean;
  busy?: boolean;
  expanded?: boolean;
  accessibilityLabel?: string;
  /** Runs on touch down so rows can warm a destination before navigation mounts. */
  onPressIn?: () => void;
  /** A `Link.Menu` the row opens on a long press. Only a row with an `href` shows it. */
  menu?: ReactNode;
}

/** Where the row goes when pressed: a route, an action, or nowhere. */
export type RowTarget = { href: Href; onClick?: never } | { href?: never; onClick?: () => void };

/** One line in a long or live list. Short fixed groups use a SwiftUI `Form` instead. */
export function Row(props: RowProps & RowTarget) {
  const disabled = props.disabled === true;
  const busy = props.busy === true;
  const accessibilityState = { disabled, busy, expanded: props.expanded };
  const href = props.href;
  const onClick = props.onClick;

  if (href !== undefined) {
    const link = (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={accessibilityState}
        onPressIn={props.onPressIn}
      >
        {({ pressed }) => <RowBody {...props} pressed={pressed} />}
      </Pressable>
    );

    const blockWhileUnusable = (event: { preventDefault(): void }) => {
      if (disabled || busy) {
        event.preventDefault();

        return;
      }

      Keyboard.dismiss();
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

  if (onClick !== undefined) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={accessibilityState}
        disabled={disabled}
        onPress={() => {
          if (!busy) onClick();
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

function RowBody(props: RowProps & { pressed: boolean }) {
  const lane = LANES[props.lane ?? "list"];
  const accessibleType = useWindowDimensions().fontScale >= ACCESSIBILITY_FONT_SCALE;
  const metaBelow = accessibleType && props.meta !== undefined;
  const separated = lane.separated && props.separator !== false;

  const label =
    typeof props.label === "string" ? (
      <html.span style={[textStyles.rowLabel, styles.clamp]}>{props.label}</html.span>
    ) : (
      props.label
    );

  const description =
    typeof props.description === "string" ? (
      <Text size="base" tone="secondary" tabular style={styles.clamp}>
        {props.description}
      </Text>
    ) : (
      props.description
    );

  const wide = props.inset === "composer";

  return (
    <html.div
      style={[
        styles.row,
        wide && styles.rowComposer,
        props.pressed && styles.pressed,
        props.disabled === true && styles.disabled,
      ]}
    >
      {lane.slot > 0 ? (
        <html.div style={[styles.slot(lane.slot), props.align === "top" && styles.slotTop]}>
          {props.leading}
        </html.div>
      ) : null}
      <html.div
        style={[
          styles.body,
          wide && styles.bodyComposer,
          props.align === "top" && styles.bodyTop,
          heights[props.size ?? "single"],
          separated && styles.hairline,
        ]}
      >
        <html.div style={styles.text}>
          <html.div style={styles.titleLine}>
            <html.div style={styles.title}>{label}</html.div>
            {metaBelow ? null : props.meta}
          </html.div>
          {description}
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
    paddingInlineStart: space.gutter,
    backgroundColor: "transparent",
    textDecoration: "none",
  },
  rowComposer: { paddingInlineStart: space.turn },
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
  slotTop: {
    alignSelf: "flex-start",
    marginTop: space.control,
  },
  body: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: space.control,
    paddingBlock: space.control,
    paddingInlineEnd: space.gutter,
  },
  bodyComposer: { paddingInlineEnd: space.turn },
  bodyTop: {
    alignItems: "flex-start",
    paddingBlock: space.control + 2,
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
});

const heights = css.create({
  line: { minHeight: rowHeights.single - space.control * 2 },
  compact: { minHeight: rowHeights.compact },
  single: { minHeight: rowHeights.single },
  double: { minHeight: rowHeights.double },
  chat: { minHeight: rowHeights.chat },
  tall: { minHeight: rowHeights.tall },
});
