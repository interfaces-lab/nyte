import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { create, props, when } from "@stylexjs/stylex";
import { createContext, use } from "react";
import type { ComponentProps, CSSProperties, ReactElement, ReactNode } from "react";

import { hairline } from "./styles/hairline.stylex.ts";
import { focus } from "./styles/a11y.stylex.ts";
import { joinedSolid } from "./styles/button.stylex.ts";
import { controlRoot } from "./styles/control.stylex.ts";
import { button, control, glyph, media, radius, space, target } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StateStyledProps, StaticStyleProps, StyledProps, XStyle } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { intent } from "./surface-theme.ts";
import { text, truncate } from "./styles/text.stylex.ts";
import { appearance, motion, role, shadow, strokeWidth, type } from "./styles/vars.stylex.ts";
import { ControlGlyphs, Icon, IconSwap } from "./icon.tsx";
import type { GlyphSize, IconName } from "./icon.tsx";
import type { ButtonOptions, ButtonSize, ButtonTone, ButtonVariant } from "./button.types.ts";
import { Loader } from "./loader.tsx";
import { titleWhenCut } from "./overflow-title.ts";

const disabled = "[data-disabled]:not([aria-busy='true'])";

const controlStyles = create({
  base: {
    "--_btn-hit-inset": `calc(max(0px, ${target.min} - var(--_btn-height)) / 2)`,
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
    flexShrink: 0,
    height: "var(--_btn-height)",
    minWidth: target.min,
    marginBlock: "var(--_btn-hit-inset)",
    paddingBlock: 0,
    borderRadius: "var(--_btn-radius)",
    borderStyle: "none",
    backgroundColor: "transparent",
    backgroundImage: {
      default: "none",
      ":hover:not([data-disabled])": {
        [media.hover]: role.layerHover,
      },
      ":active:not([data-disabled])": role.layerPressed,
    },
    fontWeight: type.weightMedium,
    cursor: {
      default: appearance.cursorInteractive,
      "[data-disabled]": "default",
    },
    whiteSpace: "nowrap",
    userSelect: "none",
    textDecoration: "none",
    color: {
      default: role.contentSecondary,
      ":hover:not([data-disabled])": {
        [media.hover]: role.contentPrimary,
      },
      ":active:not([data-disabled])": role.contentPrimary,
      "[data-pressed]:not([data-disabled])": role.contentPrimary,
      '[aria-expanded="true"]:not([data-disabled])': role.contentPrimary,
      [disabled]: role.contentDisabled,
    },
    touchAction: "manipulation",
    transitionProperty: "background-color, color",
    transitionDuration: {
      default: motion.durationFast,
      ":active:not([data-disabled])": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
    "::before": {
      content: '""',
      position: "absolute",
      insetBlock: "calc(-1 * var(--_btn-hit-inset))",
      insetInline: 0,
    },
  },
  iconOnly: {
    width: "var(--_btn-height)",
    minWidth: 0,
    marginInline: "var(--_btn-hit-inset)",
    paddingInline: button.paddingInlineTight,
    "::before": { insetInline: "calc(-1 * var(--_btn-hit-inset))" },
  },
  joined: {
    "--_btn-hit-inset": "0px",
    height: `max(var(--_btn-height), ${target.min})`,
    borderStartStartRadius: { default: 0, ":first-of-type": "var(--_btn-radius)" },
    borderEndStartRadius: { default: 0, ":first-of-type": "var(--_btn-radius)" },
    borderStartEndRadius: { default: 0, ":last-of-type": "var(--_btn-radius)" },
    borderEndEndRadius: { default: 0, ":last-of-type": "var(--_btn-radius)" },
    "::after": {
      content: { default: '""', ":first-of-type": "none" },
      position: "absolute",
      insetBlock: space.s1,
      insetInlineStart: 0,
      width: strokeWidth.hairline,
      backgroundColor: role.strokeTertiary,
      pointerEvents: "none",
    },
  },
  joinedIcon: { width: `max(var(--_btn-height), ${target.min})` },
  grouped: {
    "--_btn-radius": `calc(${radius.control} - ${space.s0_5})`,
    marginBlock: 0,
    marginInline: 0,
  },
  joinedOutline: {
    boxShadow: {
      default: `inset 0 0 0 ${strokeWidth.hairline} ${role.strokeTertiary}, ${shadow.shadowSm}`,
      [disabled]: `inset 0 0 0 ${strokeWidth.hairline} ${role.strokeTertiary}`,
    },
  },
  pill: { borderRadius: radius.pill },
  tintedSolid: {
    "--_solid-disabled-color": { default: null, [disabled]: role.buttonFill },
    "--_solid-disabled-fill": {
      default: null,
      [disabled]: `color-mix(in srgb, ${role.buttonFill} 18%, transparent)`,
    },
    opacity: { default: null, [disabled]: 0.45 },
  },
});

const group = create({
  base: {
    display: "inline-flex",
    alignItems: "center",
    gap: 0,
    minWidth: 0,
    flexWrap: "wrap",
  },
});

const ButtonGroupContext = createContext(false);

const buttonSizes = create({
  "2xs": {
    "--_btn-radius": button.radius2xs,
    "--_btn-height": control.height2xs,
    paddingInline: button.paddingInline2xs,
    gap: button.gap2xs,
  },
  xs: {
    "--_btn-radius": button.radiusXs,
    "--_btn-height": control.heightXs,
    paddingInline: button.paddingInlineXs,
    gap: button.gapXs,
  },
  sm: {
    "--_btn-radius": button.radiusSm,
    "--_btn-height": control.heightSm,
    paddingInline: button.paddingInlineSm,
    gap: button.gapSm,
  },
  md: {
    "--_btn-radius": button.radiusMd,
    "--_btn-height": control.heightMd,
    paddingInline: button.paddingInlineMd,
    gap: button.gapMd,
  },
  lg: {
    "--_btn-radius": button.radiusLg,
    "--_btn-height": control.heightLg,
    paddingInline: button.paddingInlineLg,
    gap: button.gapLg,
  },
  xl: {
    "--_btn-radius": button.radiusXl,
    "--_btn-height": control.heightXl,
    paddingInline: button.paddingInlineXl,
    gap: button.gapXl,
  },
}) satisfies Record<ButtonSize, unknown>;

const squareIconStart = create({
  "2xs": { paddingInlineStart: `calc((var(--_btn-height) - ${glyph.xs}) / 2)` },
  xs: { paddingInlineStart: `calc((var(--_btn-height) - ${glyph.xs}) / 2)` },
  sm: { paddingInlineStart: `calc((var(--_btn-height) - ${glyph.sm}) / 2)` },
  md: { paddingInlineStart: `calc((var(--_btn-height) - ${glyph.sm}) / 2)` },
  lg: { paddingInlineStart: `calc((var(--_btn-height) - ${glyph.sm}) / 2)` },
  xl: { paddingInlineStart: `calc((var(--_btn-height) - ${glyph.md}) / 2)` },
});

const squareIconEnd = create({
  "2xs": { paddingInlineEnd: `calc((var(--_btn-height) - ${glyph.xs}) / 2)` },
  xs: { paddingInlineEnd: `calc((var(--_btn-height) - ${glyph.xs}) / 2)` },
  sm: { paddingInlineEnd: `calc((var(--_btn-height) - ${glyph.sm}) / 2)` },
  md: { paddingInlineEnd: `calc((var(--_btn-height) - ${glyph.sm}) / 2)` },
  lg: { paddingInlineEnd: `calc((var(--_btn-height) - ${glyph.sm}) / 2)` },
  xl: { paddingInlineEnd: `calc((var(--_btn-height) - ${glyph.md}) / 2)` },
});

const narrowIconEnd = create({
  "2xs": { paddingInlineEnd: `calc(${button.paddingInline2xs} - ${glyph.xs} / 4)` },
  xs: { paddingInlineEnd: `calc(${button.paddingInlineXs} - ${glyph.xs} / 4)` },
  sm: { paddingInlineEnd: `calc(${button.paddingInlineSm} - ${glyph.sm} / 4)` },
  md: { paddingInlineEnd: `calc(${button.paddingInlineMd} - ${glyph.sm} / 4)` },
  lg: { paddingInlineEnd: `calc(${button.paddingInlineLg} - ${glyph.sm} / 4)` },
  xl: { paddingInlineEnd: `calc(${button.paddingInlineXl} - ${glyph.md} / 4)` },
});

const narrowIcons: ReadonlySet<IconName> = new Set([
  "chevron-down",
  "chevron-right",
  "chevron-up-down",
]);

const opticalVariants: ReadonlySet<ButtonVariant> = new Set(["ghost", "outline", "solid"]);

const pillSizes = create({
  "2xs": { paddingInline: button.pillPaddingInline2xs },
  xs: { paddingInline: button.pillPaddingInlineXs },
  sm: { paddingInline: button.pillPaddingInlineSm },
  md: { paddingInline: button.pillPaddingInlineMd },
  lg: { paddingInline: button.pillPaddingInlineLg },
  xl: { paddingInline: button.pillPaddingInlineXl },
});

const ghostFill = {
  default: "transparent",
  "[data-pressed]": role.fillSecondary,
  '[aria-expanded="true"]': role.fillSecondary,
} as const;

const buttonVariants = create({
  ghost: {
    backgroundColor: ghostFill,
    backgroundImage: {
      default: "none",
      ":hover:not([data-disabled])": { [media.hover]: `var(--_ghost-layer, ${role.layerHover})` },
      ":active:not([data-disabled])": `var(--_ghost-layer, ${role.layerPressed})`,
    },
  },
  outline: {
    color: { default: role.contentPrimary, [disabled]: role.contentDisabled },
    backgroundColor: { default: role.bgElevated, [disabled]: role.fillTertiary },
    backgroundImage: {
      default: "none",
      ":hover:not([data-disabled])": { [media.hover]: role.layerHover },
      ":active:not([data-disabled])": role.layerPressed,
      "[data-pressed]:not([data-disabled])": role.layerPressed,
      '[aria-expanded="true"]:not([data-disabled])': role.layerPressed,
    },
    "--nyte-hairline-elevation": { default: null, [`:not(${disabled})`]: shadow.shadowSm },
  },
  solid: {
    color: {
      default: role.contentOnInteractiveStrong,
      [disabled]: `var(--_solid-disabled-color, ${role.contentDisabled})`,
      ":not([data-disabled])": {
        [when.siblingBefore(`:is(${disabled})`, joinedSolid)]: {
          "@media (forced-colors: none)": {
            default: role.contentSecondary,
            ":hover:not([data-disabled])": { [media.hover]: role.contentPrimary },
            ":active": role.contentPrimary,
            "[data-pressed]": role.contentPrimary,
            '[aria-expanded="true"]': role.contentPrimary,
          },
        },
      },
    },
    backgroundColor: {
      default: role.buttonFill,
      ":hover:not([data-disabled])": {
        [media.hover]: role.buttonFillHover,
      },
      ":active:not([data-disabled])": role.buttonFillPressed,
      [disabled]: `var(--_solid-disabled-fill, ${role.fillTertiary})`,
      ":not([data-disabled])": {
        [when.siblingBefore(`:is(${disabled})`, joinedSolid)]: {
          "@media (forced-colors: none)": {
            default: role.fillTertiary,
            ":hover:not([data-disabled])": { [media.hover]: role.fillSecondary },
            ":active": role.fillPrimary,
            "[data-pressed]": role.fillSecondary,
            '[aria-expanded="true"]': role.fillSecondary,
          },
        },
      },
    },
    backgroundImage: "none",
  },
  link: {
    "--_btn-hit-inset": "0px",
    "--_btn-inline-hover": {
      default: "transparent",
      ":hover:not([data-disabled])": {
        [media.hover]: role.fillTertiary,
      },
    },
    zIndex: 0,
    alignItems: "baseline",
    height: "auto",
    minWidth: 0,
    paddingInline: 0,
    verticalAlign: "baseline",
    backgroundImage: "none",
    color: { default: "inherit", [disabled]: role.contentDisabled },
    fontSize: "inherit",
    fontWeight: "inherit",
    lineHeight: "inherit",
    letterSpacing: "inherit",
    transitionDuration: {
      default: motion.durationNormal,
      ":active:not([data-disabled])": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    "::before": {
      zIndex: -1,
      insetBlock: `calc(${space.px} * -1)`,
      insetInline: -3,
      borderRadius: radius.indicator,
      backgroundColor: "var(--_btn-inline-hover)",
      transitionProperty: "background-color",
      transitionDuration: motion.durationNormal,
    },
  },
}) satisfies Record<ButtonVariant, unknown>;

const contentStyles = create({
  content: {
    display: "inline-flex",
    minWidth: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: "inherit",
  },
  loading: { opacity: 0 },
  spinner: {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
  },
  glyphPressed: { backgroundColor: "transparent", backgroundImage: "none" },
});

export type { ButtonSize, ButtonTone, ButtonVariant } from "./button.types.ts";

export type ButtonSizing = { readonly size?: ButtonSize; readonly pill?: boolean } & (
  | { readonly iconOnly?: false; readonly children: ReactNode; readonly "aria-label"?: never }
  | { readonly iconOnly: true; readonly children?: ReactNode; readonly "aria-label": string }
);

export type ButtonLayout = Restyle<"Button">;

export interface ButtonAppearance {
  readonly icon?: IconName;
  readonly iconEnd?: IconName;
  readonly tone?: ButtonTone;
  readonly xstyle?: ButtonLayout;
}

/**
 * The props of {@linkcode Button}: a Base UI button's props plus its size, look, icons and loading
 * state. An icon-only button requires an `aria-label`.
 */
export type ButtonProps = Omit<
  StyledProps<ButtonPrimitive.Props>,
  "xstyle" | "children" | "aria-label"
> &
  ButtonSizing &
  ButtonAppearance &
  Omit<ButtonOptions, "size" | "tone" | "disabled"> & {
    /** Why the button is disabled. It shows on hover, and the button stays focusable to reach it. */
    readonly disabledReason?: string;
  };

const glyphSizes = {
  text: { "2xs": "xs", xs: "xs", sm: "sm", md: "sm", lg: "sm", xl: "md" },
  iconOnly: { "2xs": "xs", xs: "xs", sm: "sm", md: "md", lg: "md", xl: "lg" },
} as const satisfies Record<string, Record<ButtonSize, GlyphSize>>;

export function buttonGlyphSize(size: ButtonSize, iconOnly: boolean): GlyphSize {
  return glyphSizes[iconOnly ? "iconOnly" : "text"][size];
}

type ButtonStyleOptions = Omit<ButtonAppearance, "xstyle" | "icon"> & {
  readonly iconOnly?: boolean;
  readonly iconStart?: boolean;
  readonly joined?: boolean;
  readonly grouped?: boolean;
  readonly pill?: boolean;
  readonly xstyle?: XStyle;
};

export function buttonStyle(
  variant: ButtonVariant,
  size: ButtonSize,
  options: ButtonStyleOptions & { readonly className?: string; readonly style?: CSSProperties },
  glyphPressed?: boolean,
): StaticStyleProps;
export function buttonStyle<State>(
  variant: ButtonVariant,
  size: ButtonSize,
  options: ButtonStyleOptions & StateStyledProps<State>,
  glyphPressed?: boolean,
): StateStyledProps<State>;
export function buttonStyle<State>(
  variant: ButtonVariant,
  size: ButtonSize,
  {
    iconOnly = false,
    iconStart = false,
    iconEnd,
    joined = false,
    grouped = false,
    pill = false,
    tone = "neutral",
    xstyle,
    className,
    style,
  }: ButtonStyleOptions & StateStyledProps<State>,
  glyphPressed = false,
): StateStyledProps<State> {
  return mergeStyleProps(
    props(
      size === "2xs" || size === "xs" ? text.sm : text.base,
      tone !== "neutral" && intent[tone],
      controlStyles.base,
      controlRoot,
      buttonSizes[size],
      pill && pillSizes[size],
      iconOnly && controlStyles.iconOnly,
      buttonVariants[variant],
      variant === "solid" && tone !== "neutral" && controlStyles.tintedSolid,
      iconStart && !iconOnly && !pill && opticalVariants.has(variant) && squareIconStart[size],
      iconEnd !== undefined &&
        !iconOnly &&
        !pill &&
        opticalVariants.has(variant) &&
        (narrowIcons.has(iconEnd) ? narrowIconEnd[size] : squareIconEnd[size]),
      variant === "outline" && (joined ? controlStyles.joinedOutline : hairline.controlRing),
      pill && controlStyles.pill,
      joined && controlStyles.joined,
      grouped && controlStyles.grouped,
      joined && variant === "solid" && joinedSolid,
      joined && iconOnly && controlStyles.joinedIcon,
      size === "2xs" ? focus.ringInset : focus.ring,
      xstyle,
      glyphPressed && contentStyles.glyphPressed,
    ),
    className,
    style,
  );
}

export function tooltipTitle(iconOnly: boolean, label: string | undefined): string | undefined {
  return iconOnly ? label : undefined;
}

function ButtonContent({
  icon,
  iconEnd,
  size,
  iconOnly,
  children,
  loading = false,
}: Pick<ButtonAppearance, "icon" | "iconEnd"> & {
  readonly size: ButtonSize;
  readonly iconOnly: boolean;
  readonly children: ReactNode;
  readonly loading?: boolean;
}): ReactElement {
  return (
    <ControlGlyphs>
      <span {...props(contentStyles.content, loading && contentStyles.loading)}>
        {icon !== undefined && <IconSwap name={icon} size={buttonGlyphSize(size, iconOnly)} />}
        {children}
        {iconEnd !== undefined && !iconOnly && (
          <IconSwap name={iconEnd} size={buttonGlyphSize(size, false)} />
        )}
      </span>
      {loading && (
        <span aria-hidden="true" {...props(contentStyles.spinner)}>
          <Loader />
        </span>
      )}
    </ControlGlyphs>
  );
}

export function Button({
  variant = "ghost",
  size = "md",
  iconOnly = false,
  pill = false,
  icon,
  iconEnd,
  tone,
  xstyle,
  className,
  style,
  children,
  disabled = false,
  disabledReason,
  loading = false,
  ...rest
}: ButtonProps): ReactElement {
  const joined = use(ButtonGroupContext);
  const showReason = disabled && disabledReason !== undefined;

  return (
    <ButtonPrimitive
      title={showReason ? disabledReason : tooltipTitle(iconOnly, rest["aria-label"])}
      aria-busy={loading || undefined}
      focusableWhenDisabled={showReason || loading}
      {...rest}
      disabled={disabled || loading}
      {...buttonStyle(variant, size, {
        iconOnly,
        iconStart: icon !== undefined,
        iconEnd,
        joined,
        pill,
        tone,
        xstyle,
        className,
        style,
      })}
    >
      <ButtonContent
        icon={icon}
        iconEnd={iconEnd}
        size={size}
        iconOnly={iconOnly}
        loading={loading}
      >
        {children}
      </ButtonContent>
    </ButtonPrimitive>
  );
}

const picker = create({
  trigger: {
    maxWidth: 180,
  },
  value: {
    display: "block",
    flex: 1,
    minWidth: 0,
    fontFamily: "inherit",
    textAlign: "start",
  },
});

const pickerWidths = create({
  standard: {},
  wide: { maxWidth: "100%" },
});

export type PickerTriggerProps = Omit<StyledProps<ButtonPrimitive.Props>, "xstyle"> & {
  readonly width?: keyof typeof pickerWidths;
  readonly xstyle?: ButtonLayout;
};

export function PickerTrigger({
  width = "standard",
  children,
  xstyle,
  className,
  style,
  ...rest
}: PickerTriggerProps): ReactElement {
  return (
    <ButtonPrimitive
      {...rest}
      {...buttonStyle("outline", "md", {
        xstyle: [picker.trigger, pickerWidths[width], xstyle],
        className,
        style,
      })}
    >
      <ControlGlyphs>
        <span onPointerEnter={titleWhenCut} {...props(truncate, picker.value)}>
          {children}
        </span>
        <Icon name="chevron-down" size="xs" />
      </ControlGlyphs>
    </ButtonPrimitive>
  );
}

export function ButtonLink({
  variant = "ghost",
  size = "md",
  iconOnly = false,
  pill = false,
  icon,
  iconEnd,
  tone,
  xstyle,
  className,
  style,
  children,
  ...rest
}: Omit<StyledProps<ComponentProps<"a">>, "xstyle" | "children" | "aria-label" | "href"> &
  ButtonSizing &
  ButtonAppearance & {
    readonly href: string;
    readonly variant?: ButtonVariant;
  }): ReactElement {
  const joined = use(ButtonGroupContext);

  return (
    <a
      title={tooltipTitle(iconOnly, rest["aria-label"])}
      {...rest}
      {...buttonStyle(variant, size, {
        iconOnly,
        iconStart: icon !== undefined,
        iconEnd,
        joined,
        pill,
        tone,
        xstyle,
        className,
        style,
      })}
    >
      <ButtonContent icon={icon} iconEnd={iconEnd} size={size} iconOnly={iconOnly}>
        {children}
      </ButtonContent>
    </a>
  );
}

export function ButtonGroup({
  xstyle,
  className,
  style,
  children,
  ...rest
}: StyledProps<ComponentProps<"div">, Restyle<"ButtonGroup">>): ReactElement {
  return (
    <div
      role="group"
      data-slot="button-group"
      {...rest}
      {...mergeStyleProps(props(group.base, xstyle), className, style)}
    >
      <ButtonGroupContext value={true}>{children}</ButtonGroupContext>
    </div>
  );
}

function SplitButtonMenuTrigger({
  icon = "chevron-down",
  ...rest
}: Omit<ButtonProps, "iconOnly" | "children" | "aria-label"> & {
  readonly "aria-label": string;
}): ReactElement {
  return <Button {...rest} icon={icon} iconOnly />;
}

export const SplitButton = { Root: ButtonGroup, Main: Button, MenuTrigger: SplitButtonMenuTrigger };
