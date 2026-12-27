export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

function mix(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

/** The composer's frame while it grows into the attachment menu. Progress runs from 0 to 1. */
export function composerMorphFrame(composer: Frame, menu: Frame, progress: number): Frame {
  return {
    x: mix(composer.x, menu.x, progress),
    y: mix(composer.y, menu.y, progress),
    width: mix(composer.width, menu.width, progress),
    height: mix(composer.height, menu.height, progress),
    radius: mix(composer.radius, menu.radius, progress),
  };
}
