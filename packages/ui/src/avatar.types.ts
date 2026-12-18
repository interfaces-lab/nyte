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
  readonly corners?: AvatarCorners;
  readonly variant?: AvatarVariant;
  readonly size?: AvatarSize;
  readonly tone?: AvatarTone;
}

/** The props `AvatarGroup` takes on the web and in React Native. */
export interface AvatarGroupOptions {
  readonly corners?: AvatarCorners;
  readonly max?: number;
  readonly size?: AvatarSize;
  readonly total?: number;
}
