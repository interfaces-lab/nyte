import type { ComponentProps, ReactElement } from "react";
import { css, html } from "react-strict-dom";

import type { BadgeOptions } from "./badge.types.ts";
import { Text } from "./text.native.tsx";
import { radius, role, space, tint } from "./tokens.native.ts";

const styles = css.create({
  root: {
    display: "flex",
    flexDirection: "row",
    alignSelf: "flex-start",
    alignItems: "center",
    gap: space.s1,
    height: space.s5,
    paddingInline: space.s1_5,
    borderRadius: radius.indicator,
    backgroundColor: role.fillTertiary,
  },
  dot: {
    width: space.s1_5,
    height: space.s1_5,
    borderRadius: radius.pill,
    backgroundColor: role.contentTertiary,
  },
});

const fills = css.create({
  neutral: {},
  info: { backgroundColor: tint.blueFillTertiary },
  success: { backgroundColor: tint.greenFillTertiary },
  warning: { backgroundColor: tint.yellowFillTertiary },
  danger: { backgroundColor: tint.redFillTertiary },
});

const inks = css.create({
  neutral: { color: role.contentSecondary },
  info: { color: tint.blueContentSecondary },
  success: { color: tint.greenContentSecondary },
  warning: { color: tint.yellowContentSecondary },
  danger: { color: tint.redContentAccent },
});

const dots = css.create({
  neutral: {},
  info: { backgroundColor: tint.blueContentAccent },
  success: { backgroundColor: tint.greenContentAccent },
  warning: { backgroundColor: tint.yellowContentAccent },
  danger: { backgroundColor: tint.redContentAccent },
});

/** The props of {@linkcode Badge}: an `html.div`'s props, its tone and whether it shows a dot. */
export type BadgeProps = ComponentProps<typeof html.div> & BadgeOptions;

/** A short status or count in a small tinted label, such as "Passing" or "3 new". */
export function Badge({
  tone = "neutral",
  dot = false,
  children,
  style,
  ...rest
}: BadgeProps): ReactElement {
  return (
    <html.div {...rest} style={[styles.root, fills[tone], style]}>
      {dot ? <html.div style={[styles.dot, dots[tone]]} /> : null}
      <Text size="sm" weight="medium" tabular style={inks[tone]}>
        {children}
      </Text>
    </html.div>
  );
}
