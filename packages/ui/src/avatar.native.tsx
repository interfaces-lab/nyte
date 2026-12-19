import { Children, createContext, isValidElement, use, useState } from "react";
import type { ComponentProps, ReactElement } from "react";
import { css, html } from "react-strict-dom";

import type {
  AvatarCorners,
  AvatarGroupOptions,
  AvatarOptions,
  AvatarSize,
} from "./avatar.types.ts";
import { avatar, hairline, radius, role, space, tint } from "./tokens.native.ts";

export type { AvatarCorners, AvatarSize, AvatarTone, AvatarVariant } from "./avatar.types.ts";

const styles = css.create({
  root: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    overflow: "hidden",
    fontWeight: 500,
    lineHeight: 1,
  },
  ring: {
    position: "absolute",
    inset: 0,
    borderRadius: "inherit",
    borderWidth: hairline,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
    pointerEvents: "none",
  },
  image: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
  },
  hidden: { opacity: 0 },
  group: { display: "flex", flexDirection: "row", alignItems: "center", alignSelf: "flex-start" },
  groupItem: { position: "relative", flexShrink: 0, backgroundColor: role.bgBase },
  groupOverflow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    fontWeight: 500,
    fontVariant: "tabular-nums",
    lineHeight: 1,
  },
  circle: { borderRadius: radius.pill },
});

const sizes = css.create({
  xs: { width: avatar.xs, height: avatar.xs, fontSize: 9 },
  sm: { width: avatar.sm, height: avatar.sm, fontSize: 10 },
  md: { width: avatar.md, height: avatar.md, fontSize: 11 },
  lg: { width: avatar.lg, height: avatar.lg, fontSize: 14 },
});

const overflowSizes = css.create({
  xs: { minWidth: avatar.xs, height: avatar.xs, paddingInline: space.s0_5, fontSize: 9 },
  sm: { minWidth: avatar.sm, height: avatar.sm, paddingInline: space.s1, fontSize: 10 },
  md: { minWidth: avatar.md, height: avatar.md, paddingInline: space.s1, fontSize: 11 },
  lg: { minWidth: avatar.lg, height: avatar.lg, paddingInline: space.s1_5, fontSize: 13 },
});

const rounded = css.create({
  xs: { borderRadius: radius.indicator },
  sm: { borderRadius: radius.indicator },
  md: { borderRadius: radius.control },
  lg: { borderRadius: radius.control },
});

const itemPaddings = css.create({
  xs: { padding: space.px },
  sm: { padding: space.px },
  md: { padding: space.s0_5 },
  lg: { padding: space.s0_5 },
});

const overlaps = css.create({
  xs: { marginInlineStart: -space.s1_5 },
  sm: { marginInlineStart: -space.s1_5 },
  md: { marginInlineStart: -space.s2 },
  lg: { marginInlineStart: -space.s2_5 },
});

const tones = css.create({
  neutral: { backgroundColor: role.fillTertiary, color: role.contentPrimary },
  orange: { backgroundColor: tint.orangeFillTertiary, color: tint.orangeContentAccent },
  blue: { backgroundColor: tint.blueFillTertiary, color: tint.blueContentAccent },
  violet: { backgroundColor: tint.purpleFillTertiary, color: tint.purpleContentAccent },
  green: { backgroundColor: tint.greenFillTertiary, color: tint.greenContentAccent },
});

const corner = (corners: AvatarCorners, size: AvatarSize) =>
  corners === "circle" ? styles.circle : rounded[size];

const GroupContext = createContext<Pick<AvatarOptions, "corners" | "size">>({});

const LoadContext = createContext<{
  readonly loaded: boolean;
  readonly setLoaded: (loaded: boolean) => void;
}>({ loaded: false, setLoaded: () => undefined });

/** The props of {@linkcode Avatar}: an `html.div`'s props plus its size, shape, ring and tone. */
export type AvatarProps = ComponentProps<typeof html.div> & AvatarOptions;

/** A person or account as a photo, with initials in its place until the photo loads or if it fails. */
export function Avatar({
  corners,
  variant = "outline",
  size,
  tone = "neutral",
  children,
  style,
  ...rest
}: AvatarProps): ReactElement {
  const group = use(GroupContext);
  const [loaded, setLoaded] = useState(false);
  const resolvedSize = size ?? group.size ?? "md";

  return (
    <html.div
      {...rest}
      style={[
        styles.root,
        sizes[resolvedSize],
        corner(corners ?? group.corners ?? "circle", resolvedSize),
        tones[tone],
        style,
      ]}
    >
      <LoadContext value={{ loaded, setLoaded }}>{children}</LoadContext>
      {variant === "outline" ? <html.div style={styles.ring} /> : null}
    </html.div>
  );
}

/** The props of {@linkcode AvatarGroup}: an `html.div`'s props and how it sizes and counts its avatars. */
export type AvatarGroupProps = ComponentProps<typeof html.div> & AvatarGroupOptions;

/** A row of overlapping avatars that shows the first `max` and counts the rest as +N. */
export function AvatarGroup({
  children,
  corners = "circle",
  max = 5,
  size = "md",
  total,
  style,
  ...rest
}: AvatarGroupProps): ReactElement {
  const items = Children.toArray(children).filter(isValidElement);
  const visible = items.slice(0, max);
  const overflowCount = Math.max((total ?? items.length) - visible.length, 0);
  const item = (index: number) => [
    styles.groupItem,
    itemPaddings[size],
    corner(corners, size),
    index > 0 && overlaps[size],
  ];

  return (
    <html.div {...rest} style={[styles.group, style]}>
      <GroupContext value={{ corners, size }}>
        {visible.map((child, index) => (
          <html.div key={child.key ?? index} style={item(index)}>
            {child}
          </html.div>
        ))}
      </GroupContext>
      {overflowCount > 0 ? (
        <html.div style={item(visible.length)}>
          <html.div
            role="img"
            aria-label={`${overflowCount} more`}
            style={[styles.groupOverflow, overflowSizes[size], corner(corners, size)]}
          >
            <html.span>{`+${overflowCount}`}</html.span>
            <html.div style={styles.ring} />
          </html.div>
        </html.div>
      ) : null}
    </html.div>
  );
}

/**
 * The props of {@linkcode AvatarImage}: an `html.img`'s props without `onLoad` and `onError`, which
 * the image uses to show itself once it loads.
 */
export type AvatarImageProps = Omit<ComponentProps<typeof html.img>, "onLoad" | "onError">;

/** The photo inside an {@linkcode Avatar}. It stays hidden until it loads. */
export function AvatarImage({ style, ...rest }: AvatarImageProps): ReactElement {
  const { loaded, setLoaded } = use(LoadContext);

  return (
    <html.img
      {...rest}
      onLoad={() => setLoaded(true)}
      onError={() => setLoaded(false)}
      style={[styles.image, !loaded && styles.hidden, style]}
    />
  );
}

/** What an {@linkcode Avatar} shows while its photo loads or when it fails, usually initials. */
export function AvatarFallback(props: ComponentProps<typeof html.span>): ReactElement | null {
  return use(LoadContext).loaded ? null : <html.span {...props} />;
}
