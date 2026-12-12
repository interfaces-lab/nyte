import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, shadow, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { tray } from "../theme/schema.stylex.ts";

const styles = create({
  surface: {
    boxSizing: "border-box",
    position: "relative",
    display: "flex",
    flexDirection: "column",
    width: "100%",
    minWidth: 0,
    overflow: "clip",
    borderRadius: tray.radius,
    backgroundColor: role.bgElevated,
    boxShadow: shadow.shadowMdOutline,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    minHeight: 0,
    paddingBlock: space.s3,
    paddingInline: tray.paddingInline,
  },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: space.s2 },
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
    <section data-slot="tray" aria-label={label} {...props(styles.surface)}>
      {children}
    </section>
  );
}

export function TrayCard({
  xstyle,
  ...rest
}: Omit<ComponentProps<"div">, "className" | "style"> & {
  readonly xstyle?: StyleXStyles;
}): ReactElement {
  return <div {...rest} {...props(styles.card, xstyle)} />;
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
