/** The width and height of an `Avatar`, from 20px (`xs`) to 36px (`lg`). */
export type AvatarSize = "xs" | "sm" | "md" | "lg";

export type AvatarCorners = "circle" | "rounded";

export type AvatarTone = "neutral" | "orange" | "blue" | "violet" | "green";

export type AvatarVariant = "outline" | "plain";

export interface AvatarOptions {
  /** Inside an `AvatarGroup` it defaults to the group's, otherwise `circle`. */
  readonly corners?: AvatarCorners;
  /** Defaults to `outline`. */
  readonly variant?: AvatarVariant;
  /** Inside an `AvatarGroup` it defaults to the group's, otherwise `md`. */
  readonly size?: AvatarSize;
  /** Defaults to `neutral`. */
  readonly tone?: AvatarTone;
}

export interface AvatarGroupOptions {
  /** Defaults to `circle`. */
  readonly corners?: AvatarCorners;
  /** Defaults to 5. */
  readonly max?: number;
  /** Defaults to `md`. */
  readonly size?: AvatarSize;
  readonly total?: number;
}
