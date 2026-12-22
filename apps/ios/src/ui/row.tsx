import type { ReactNode } from "react";
import { Keyboard, Pressable, useWindowDimensions } from "react-native";
import { Link } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { opacities, sizes, space, textStyles, tokens } from "./theme.ts";
import { Text } from "@nyte-ai/ui/text";

export const ACCESSIBILITY_FONT_SCALE = 1.6;

const LANES = {
  text: { slot: 0, separated: false },
  list: { slot: sizes.glyphSlot, separated: true },
  menu: { slot: 20, separated: false },
  circle: { slot: sizes.target, separated: false },
} as const;

export const rowHeights = {
  compact: 44,
  single: 52,
  detail: 56,
  double: 60,
  chat: 64,
  tall: 68,
} as const;

export interface RowProps {
  leading?: ReactNode;
  label: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  lane?: keyof typeof LANES;
  size?: keyof typeof heights;
  inset?: "screen" | "composer";
  align?: "center" | "top";
  separator?: boolean;
  disabled?: boolean;
  busy?: boolean;
  expanded?: boolean;
  accessibilityLabel?: string;
  onPressIn?: () => void;
  menu?: ReactNode;
}

export type RowTarget = { href: Href; onClick?: never } | { href?: never; onClick?: () => void };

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
