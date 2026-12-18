import { Avatar as AvatarPrimitive } from "@base-ui/react/avatar";
import { create, props } from "@stylexjs/stylex";
import { Children, createContext, isValidElement, use } from "react";
import type { ComponentProps, ReactElement } from "react";

import { hairline } from "./styles/hairline.stylex.ts";
import { avatar, button, radius, space } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { surfaceTheme } from "./surface-theme.ts";
import { role, type } from "./styles/vars.stylex.ts";

const styles = create({
  root: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    overflow: "clip",
    boxSizing: "border-box",
    fontFamily: type.fontSans,
    fontWeight: type.weightSemimedium,
    lineHeight: 1,
    userSelect: "none",
  },
  image: {
    display: "block",
    width: "100%",
    height: "100%",
    aspectRatio: "1",
    objectFit: "cover",
    borderRadius: "inherit",
  },
  fallback: {
    display: "flex",
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "inherit",
    backgroundColor: "inherit",
    color: "inherit",
    font: "inherit",
  },
  group: {
    isolation: "isolate",
    display: "inline-flex",
    alignItems: "center",
  },
  groupItem: {
    position: "relative",
    flexShrink: 0,
  },
  groupOverflow: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    boxSizing: "border-box",
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    fontFamily: type.fontSans,
    fontWeight: type.weightSemimedium,
    fontVariantNumeric: "tabular-nums",
    lineHeight: 1,
    userSelect: "none",
  },
});

const sizeStyles = create({
  xs: { width: avatar.xs, height: avatar.xs, fontSize: 9 },
  sm: { width: avatar.sm, height: avatar.sm, fontSize: 10 },
  md: { width: avatar.md, height: avatar.md, fontSize: 11 },
  lg: { width: avatar.lg, height: avatar.lg, fontSize: 14 },
});

const overflowSizeStyles = create({
  xs: { minWidth: avatar.xs, height: avatar.xs, paddingInline: space.s0_5, fontSize: 9 },
  sm: { minWidth: avatar.sm, height: avatar.sm, paddingInline: space.s1, fontSize: 10 },
  md: { minWidth: avatar.md, height: avatar.md, paddingInline: space.s1, fontSize: 11 },
  lg: { minWidth: avatar.lg, height: avatar.lg, paddingInline: space.s1_5, fontSize: 13 },
});

const circleRadius = create({
  base: { borderRadius: radius.pill },
});

const roundedRadius = create({
  xs: { borderRadius: radius.indicator },
  sm: { borderRadius: radius.indicator },
  md: { borderRadius: button.radiusSm },
  lg: { borderRadius: radius.control },
});

const groupItemPadding = create({
  xs: { padding: space.px },
  sm: { padding: space.px },
  md: { padding: space.s0_5 },
  lg: { padding: space.s0_5 },
});

const groupItemOverlap = create({
  xs: { marginInlineStart: `calc(${space.s1_5} * -1)` },
  sm: { marginInlineStart: `calc(${space.s1_5} * -1)` },
  md: { marginInlineStart: `calc(${space.s2} * -1)` },
  lg: { marginInlineStart: `calc(${space.s2_5} * -1)` },
});

const circleCutout = create({
  xs: {
    maskImage: {
      default: `radial-gradient(ellipse 50% 50% at calc(150% - ${space.s1_5}) 50%, transparent calc(100% - 0.5px), black 100%)`,
      ":dir(rtl)": `radial-gradient(ellipse 50% 50% at calc(-50% + ${space.s1_5}) 50%, transparent calc(100% - 0.5px), black 100%)`,
    },
  },
  sm: {
    maskImage: {
      default: `radial-gradient(ellipse 50% 50% at calc(150% - ${space.s1_5}) 50%, transparent calc(100% - 0.5px), black 100%)`,
      ":dir(rtl)": `radial-gradient(ellipse 50% 50% at calc(-50% + ${space.s1_5}) 50%, transparent calc(100% - 0.5px), black 100%)`,
    },
  },
  md: {
    maskImage: {
      default: `radial-gradient(ellipse 50% 50% at calc(150% - ${space.s2}) 50%, transparent calc(100% - 0.5px), black 100%)`,
      ":dir(rtl)": `radial-gradient(ellipse 50% 50% at calc(-50% + ${space.s2}) 50%, transparent calc(100% - 0.5px), black 100%)`,
    },
  },
  lg: {
    maskImage: {
      default: `radial-gradient(ellipse 50% 50% at calc(150% - ${space.s2_5}) 50%, transparent calc(100% - 0.5px), black 100%)`,
      ":dir(rtl)": `radial-gradient(ellipse 50% 50% at calc(-50% + ${space.s2_5}) 50%, transparent calc(100% - 0.5px), black 100%)`,
    },
  },
});

const roundedCutout = create({
  xs: {
    maskImage: {
      default: `linear-gradient(to right, black calc(100% - ${space.s1_5} - 0.5px), transparent calc(100% - ${space.s1_5}))`,
      ":dir(rtl)": `linear-gradient(to left, black calc(100% - ${space.s1_5} - 0.5px), transparent calc(100% - ${space.s1_5}))`,
    },
  },
  sm: {
    maskImage: {
      default: `linear-gradient(to right, black calc(100% - ${space.s1_5} - 0.5px), transparent calc(100% - ${space.s1_5}))`,
      ":dir(rtl)": `linear-gradient(to left, black calc(100% - ${space.s1_5} - 0.5px), transparent calc(100% - ${space.s1_5}))`,
    },
  },
  md: {
    maskImage: {
      default: `linear-gradient(to right, black calc(100% - ${space.s2} - 0.5px), transparent calc(100% - ${space.s2}))`,
      ":dir(rtl)": `linear-gradient(to left, black calc(100% - ${space.s2} - 0.5px), transparent calc(100% - ${space.s2}))`,
    },
  },
  lg: {
    maskImage: {
      default: `linear-gradient(to right, black calc(100% - ${space.s2_5} - 0.5px), transparent calc(100% - ${space.s2_5}))`,
      ":dir(rtl)": `linear-gradient(to left, black calc(100% - ${space.s2_5} - 0.5px), transparent calc(100% - ${space.s2_5}))`,
    },
  },
});

const toneFill = create({
  base: {
    backgroundColor: role.fillTertiary,
    color: role.contentPrimary,
  },
});

const toneScopes = {
  neutral: null,
  orange: surfaceTheme.orange,
  blue: surfaceTheme.blue,
  violet: surfaceTheme.purple,
  green: surfaceTheme.green,
} as const;

/** The width and height of an {@linkcode Avatar}, from 20px (`xs`) to 36px (`lg`). */
export type AvatarSize = keyof typeof sizeStyles;

/** Whether an {@linkcode Avatar} is fully round or a rounded square. */
export type AvatarCorners = "circle" | "rounded";

/** The hue of an {@linkcode Avatar}'s fallback fill and initials. */
export type AvatarTone = keyof typeof toneScopes;

/** Whether an {@linkcode Avatar} draws a hairline ring around its image (`outline`) or none (`plain`). */
export type AvatarVariant = "outline" | "plain";

interface AvatarGroupValue {
  readonly corners?: AvatarCorners;
  readonly size?: AvatarSize;
}

const AvatarGroupContext = createContext<AvatarGroupValue>({});

/** A person or account as a photo, with initials in its place until the photo loads or if it fails. */
export function Avatar({
  className,
  corners,
  variant = "outline",
  size,
  tone = "neutral",
  style,
  xstyle,
  ...rest
}: StyledProps<AvatarPrimitive.Root.Props, Restyle<"Avatar">> & {
  readonly corners?: AvatarCorners;
  readonly variant?: AvatarVariant;
  readonly size?: AvatarSize;
  readonly tone?: AvatarTone;
}) {
  const group = use(AvatarGroupContext);
  const resolvedSize = size ?? group.size ?? "md";
  const resolvedCorners = corners ?? group.corners ?? "circle";

  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      data-size={resolvedSize}
      data-tone={tone}
      {...mergeStyleProps(
        props(
          toneScopes[tone],
          styles.root,
          sizeStyles[resolvedSize],
          resolvedCorners === "circle" ? circleRadius.base : roundedRadius[resolvedSize],
          toneFill.base,
          variant === "outline" && hairline.ringAfter,
          xstyle,
        ),
        className,
        style,
      )}
      {...rest}
    />
  );
}

/** A row of overlapping avatars that shows the first `max` and counts the rest as +N. */
export function AvatarGroup({
  children,
  className,
  corners = "circle",
  max = 5,
  size = "md",
  style,
  total,
  xstyle,
  ...rest
}: StyledProps<ComponentProps<"div">> & {
  readonly corners?: AvatarCorners;
  readonly max?: number;
  readonly size?: AvatarSize;
  readonly total?: number;
}): ReactElement {
  const items = Children.toArray(children).filter(isValidElement);
  const visible = items.slice(0, max);
  const overflowCount = Math.max((total ?? items.length) - visible.length, 0);
  const cutout = corners === "circle" ? circleCutout[size] : roundedCutout[size];
  const radiusStyle = corners === "circle" ? circleRadius.base : roundedRadius[size];

  return (
    <div
      data-slot="avatar-group"
      data-corners={corners}
      {...mergeStyleProps(props(styles.group, xstyle), className, style)}
      {...rest}
    >
      <AvatarGroupContext value={{ corners, size }}>
        {visible.map((child, index) => {
          const isLast = index === visible.length - 1 && overflowCount === 0;

          return (
            <div
              key={child.key ?? index}
              data-slot="avatar-group-item"
              {...props(
                styles.groupItem,
                groupItemPadding[size],
                corners === "circle" && circleRadius.base,
                index > 0 && groupItemOverlap[size],
                !isLast && cutout,
              )}
            >
              {child}
            </div>
          );
        })}
      </AvatarGroupContext>
      {overflowCount > 0 && (
        <div
          data-slot="avatar-group-item"
          {...props(
            styles.groupItem,
            groupItemPadding[size],
            corners === "circle" && circleRadius.base,
            visible.length > 0 && groupItemOverlap[size],
          )}
        >
          <div
            role="img"
            aria-label={`${overflowCount} more`}
            data-slot="avatar-group-overflow"
            {...props(
              styles.groupOverflow,
              overflowSizeStyles[size],
              radiusStyle,
              hairline.ringAfter,
            )}
          >
            {`+${overflowCount}`}
          </div>
        </div>
      )}
    </div>
  );
}

/** The photo inside an {@linkcode Avatar}. It stays hidden until it loads. */
export const AvatarImage = styled(
  "AvatarImage",
  AvatarPrimitive.Image,
  styles.image,
  "avatar-image",
);

/** What an {@linkcode Avatar} shows while its photo loads or when it fails, usually initials. */
export const AvatarFallback = styled(
  "AvatarFallback",
  AvatarPrimitive.Fallback,
  styles.fallback,
  "avatar-fallback",
);
