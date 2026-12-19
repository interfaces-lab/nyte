/** The width and height of an `Avatar`, from 20px (`xs`) to 36px (`lg`). */
export type AvatarSize = "xs" | "sm" | "md" | "lg";

/** Whether an `Avatar` is fully round or a rounded square. */
export type AvatarCorners = "circle" | "rounded";

/** The hue of an `Avatar`'s fallback fill and initials. */
export type AvatarTone = "neutral" | "orange" | "blue" | "violet" | "green";

/** Whether an `Avatar` draws a hairline ring around its image (`outline`) or none (`plain`). */
export type AvatarVariant = "outline" | "plain";

/** The props `Avatar` takes on the web and in React Native. */
export interface AvatarOptions {
  /** The avatar's shape. Inside an `AvatarGroup` it defaults to the group's, otherwise `circle`. */
  readonly corners?: AvatarCorners;
  /** Whether a hairline ring goes around the edge. Defaults to `outline`. */
  readonly variant?: AvatarVariant;
  /** The avatar's size. Inside an `AvatarGroup` it defaults to the group's, otherwise `md`. */
  readonly size?: AvatarSize;
  /** The hue of the fallback. A loaded photo covers it. Defaults to `neutral`. */
  readonly tone?: AvatarTone;
}

/** The props `AvatarGroup` takes on the web and in React Native. */
export interface AvatarGroupOptions {
  /** The shape of every avatar in the group and of the +N count. Defaults to `circle`. */
  readonly corners?: AvatarCorners;
  /** How many avatars show before the rest become a +N count. Defaults to 5. */
  readonly max?: number;
  /** The size of every avatar in the group and of the +N count. Defaults to `md`. */
  readonly size?: AvatarSize;
  /** How many people there are in all, when that's more than the avatars passed as children. */
  readonly total?: number;
}
