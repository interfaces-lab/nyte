import { create, props } from "@stylexjs/stylex";
import { Children, Fragment, createContext, isValidElement, use } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { Button } from "./button.tsx";
import type { ButtonProps } from "./button.tsx";
import { Icon } from "./icon.tsx";
import { mergeStyleProps } from "./style.ts";
import { titleWhenCut } from "./overflow-title.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { text, truncate } from "./styles/text.stylex.ts";
import { role, type } from "./styles/vars.stylex.ts";

type Size = "sm" | "md";

const SizeContext = createContext<Size>("md");

const styles = create({
  root: {
    display: "flex",
    alignItems: "center",
    minWidth: 0,
    whiteSpace: "nowrap",
    color: role.contentSecondary,
  },
  separator: {
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    color: role.contentQuaternary,
  },
  crumb: { minWidth: 0, flexShrink: 1000 },
  currentCrumb: { flexShrink: 0, maxWidth: "100%" },
  current: { color: role.contentPrimary, fontWeight: type.weightMedium },
});

export type BreadcrumbsProps = StyledProps<ComponentProps<"nav">, Restyle<"Breadcrumbs">> & {
  /** Defaults to `md`. */
  readonly size?: Size;
};

export function Breadcrumbs({
  size = "md",
  children,
  className,
  style,
  xstyle,
  ...rest
}: BreadcrumbsProps): ReactElement {
  return (
    <nav
      {...rest}
      {...mergeStyleProps(
        props(size === "sm" ? text.sm : text.base, styles.root, xstyle),
        className,
        style,
      )}
    >
      <SizeContext value={size}>
        {Children.toArray(children).map((child, index) => (
          <Fragment key={isValidElement(child) ? child.key : index}>
            {index > 0 && (
              <span aria-hidden="true" {...props(styles.separator)}>
                <Icon name="chevron-right" size="2xs" />
              </span>
            )}
            {child}
          </Fragment>
        ))}
      </SizeContext>
    </nav>
  );
}

export type BreadcrumbsCrumbProps = Omit<
  ButtonProps,
  | "variant"
  | "size"
  | "iconOnly"
  | "pill"
  | "icon"
  | "iconEnd"
  | "tone"
  | "xstyle"
  | "children"
  | "aria-label"
> & {
  readonly icon?: ReactNode;
  readonly current?: boolean;
  readonly children: ReactNode;
};

function BreadcrumbsCrumb({
  icon,
  current = false,
  children,
  ...rest
}: BreadcrumbsCrumbProps): ReactElement {
  return (
    <Button
      aria-current={current ? "location" : undefined}
      {...rest}
      variant="ghost"
      size={use(SizeContext)}
      iconOnly={false}
      xstyle={[styles.crumb, current && styles.currentCrumb]}
    >
      {icon}
      <span onPointerEnter={titleWhenCut} {...props(truncate, current && styles.current)}>
        {children}
      </span>
    </Button>
  );
}

Breadcrumbs.Crumb = BreadcrumbsCrumb;
