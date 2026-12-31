import { Card } from "@nyte-ai/ui/card";
import { gap, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { tray } from "../theme/schema.stylex.ts";

const styles = create({
  surface: { width: "100%", overflow: "clip", borderRadius: tray.radius },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    minHeight: 0,
    paddingBlock: space.s3,
    paddingInline: tray.paddingInline,
    color: role.contentSecondary,
  },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: gap.controls },
  end: { marginInlineStart: "auto" },
  status: {
    margin: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
    overflowWrap: "anywhere",
  },
});

export function TraySurface({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Card
      variant="floating"
      padding={0}
      gap={0}
      data-slot="tray"
      aria-label={label}
      xstyle={styles.surface}
    >
      {children}
    </Card>
  );
}

export function TrayCard({
  xstyle,
  ...rest
}: Omit<ComponentProps<"div">, "className" | "style"> & {
  readonly xstyle?: StyleXStyles;
}): ReactElement {
  return <div {...rest} {...props(text.base, styles.card, xstyle)} />;
}

export function TrayActions({
  start,
  children,
}: {
  readonly start?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div {...props(styles.actions)}>
      {start}
      {start === undefined ? (
        children
      ) : (
        <div {...props(styles.actions, styles.end)}>{children}</div>
      )}
    </div>
  );
}

export function TrayStatus({
  role: ariaRole,
  ...rest
}: Omit<ComponentProps<"p">, "className" | "style" | "role"> & {
  readonly role?: "alert" | "status";
}): ReactElement {
  return (
    <p
      role={ariaRole}
      {...rest}
      {...props(text.sm, ariaRole === "alert" && intent.danger, styles.status)}
    />
  );
}
