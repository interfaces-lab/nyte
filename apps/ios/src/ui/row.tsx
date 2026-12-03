import { createContext, use } from "react";
import type { ReactNode } from "react";
import { Pressable, useWindowDimensions } from "react-native";
import { Link } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import {
  glyphs,
  lanes,
  layout,
  rowHeights,
  states,
  textStyles,
  tokens,
  useTheme,
} from "./theme.ts";
import type { LaneKind, RowHeight } from "./theme.ts";

const LaneContext = createContext<LaneKind | undefined>(undefined);

export function Lane({ kind, children }: { kind: LaneKind; children: ReactNode }) {
  return <LaneContext value={kind}>{children}</LaneContext>;
}

function useLane(): LaneKind {
  const kind = use(LaneContext);

  if (kind === undefined) throw new Error("A Row needs a Lane or a SettingsGroup.");

  return kind;
}

export interface RowProps {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  metaAlign?: "title";
  accessory?: ReactNode;
  height?: RowHeight;
  last?: boolean;
  disabled?: boolean;
  busy?: boolean;
  expanded?: boolean;
  label?: string;
}

export type RowAction = { href: Href; onPress?: never } | { href?: never; onPress?: () => void };

export function Row(props: RowProps & RowAction) {
  const kind = useLane();
  const accessibleType = useWindowDimensions().fontScale >= layout.accessibilityFontScale;
  const lane = lanes[kind];
  const disabled = props.disabled === true;
  const busy = props.busy === true;
  const metaBelow = accessibleType && props.meta !== undefined;
  const metaInTitle = !metaBelow && props.metaAlign === "title";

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

  function draw(pressed: boolean) {
    return (
      <html.div
        style={[
          styles.row,
          starts[kind],
          gaps[kind],
          pressed && styles.pressed,
          disabled && styles.disabled,
        ]}
      >
        {lane.slot === 0 ? null : (
          <html.div style={[styles.slot, slots[kind]]}>{props.leading}</html.div>
        )}
        <html.div
          style={[
            styles.body,
            ends[kind],
            heights[props.height ?? "single"],
            lane.separated && props.last !== true && styles.hairline,
          ]}
        >
          <html.div style={styles.text}>
            <html.div style={styles.titleLine}>
              <html.div style={styles.title}>{title}</html.div>
              {metaInTitle ? props.meta : null}
            </html.div>
            {subtitle}
            {metaBelow ? props.meta : null}
          </html.div>
          {metaBelow || metaInTitle ? null : props.meta}
          {props.accessory}
        </html.div>
      </html.div>
    );
  }

  if (props.href !== undefined) {
    return (
      <Link
        href={props.href}
        asChild
        onPress={(event) => {
          if (disabled || busy) event.preventDefault();
        }}
      >
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={props.label}
          accessibilityState={{ disabled, busy }}
        >
          {({ pressed }) => draw(pressed)}
        </Pressable>
      </Link>
    );
  }

  const onPress = props.onPress;

  if (onPress !== undefined) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityState={{ disabled, busy, expanded: props.expanded }}
        disabled={disabled}
        onPress={() => {
          if (!busy) onPress();
        }}
      >
        {({ pressed }) => draw(pressed)}
      </Pressable>
    );
  }

  return draw(false);
}

export function Accessory({ kind }: { kind: "push" | "menu" | "checked" | "unchecked" }) {
  const theme = useTheme();

  if (kind === "unchecked") return <html.div style={styles.check} aria-hidden />;

  if (kind === "checked") {
    return (
      <html.div style={styles.check} aria-hidden>
        <SymbolView name="checkmark" size={glyphs.check} weight="semibold" tintColor={theme.link} />
      </html.div>
    );
  }

  return (
    <html.div style={styles.accessory} aria-hidden>
      <SymbolView
        name={kind === "push" ? "chevron.right" : "chevron.up.chevron.down"}
        size={glyphs.chevron}
        weight="semibold"
        tintColor={kind === "menu" ? theme.secondaryLabel : theme.tertiaryLabel}
      />
    </html.div>
  );
}

const styles = css.create({
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "stretch",
    alignSelf: "stretch",
    backgroundColor: "transparent",
    textDecoration: "none",
  },
  pressed: { backgroundColor: tokens.translucentCard },
  disabled: { opacity: states.disabledOpacity },
  slot: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    flexShrink: 0,
  },
  body: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: layout.controlGap,
    paddingBlock: layout.controlGap,
  },
  hairline: {
    borderBottomWidth: layout.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.divider,
  },
  text: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  titleLine: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.controlGap,
    minWidth: 0,
  },
  title: { display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0 },
  clamp: { lineClamp: 1, textAlign: "start" },
  accessory: { display: "flex", alignItems: "center", flexShrink: 0 },
  check: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: glyphs.check,
  },
});

const starts = css.create({
  list: { paddingInlineStart: lanes.list.inset },
  sheet: { paddingInlineStart: lanes.sheet.inset },
  status: { paddingInlineStart: lanes.status.inset },
  menu: { paddingInlineStart: lanes.menu.inset },
  plain: { paddingInlineStart: lanes.plain.inset },
  strip: { paddingInlineStart: lanes.strip.inset },
});

const ends = css.create({
  list: { paddingInlineEnd: lanes.list.inset },
  sheet: { paddingInlineEnd: lanes.sheet.inset },
  status: { paddingInlineEnd: lanes.status.inset },
  menu: { paddingInlineEnd: lanes.menu.inset },
  plain: { paddingInlineEnd: lanes.plain.inset },
  strip: { paddingInlineEnd: lanes.strip.inset },
});

const gaps = css.create({
  list: { gap: lanes.list.gap },
  sheet: { gap: lanes.sheet.gap },
  status: { gap: lanes.status.gap },
  menu: { gap: lanes.menu.gap },
  plain: { gap: lanes.plain.gap },
  strip: { gap: lanes.strip.gap },
});

const slots = css.create({
  list: { width: lanes.list.slot, minHeight: lanes.list.slot },
  sheet: { width: lanes.sheet.slot, minHeight: lanes.sheet.slot },
  status: { width: lanes.status.slot, minHeight: lanes.status.slot },
  menu: { width: lanes.menu.slot, minHeight: lanes.menu.slot },
  plain: { width: 0 },
  strip: { width: lanes.strip.slot, minHeight: lanes.strip.slot },
});

const heights = css.create({
  compact: { minHeight: rowHeights.compact },
  single: { minHeight: rowHeights.single },
  detail: { minHeight: rowHeights.detail },
  double: { minHeight: rowHeights.double },
  tall: { minHeight: rowHeights.tall },
});
