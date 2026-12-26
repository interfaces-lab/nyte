import { useState } from "react";
import { cursorStore } from "./cursors.ts";

export interface Place {
  readonly path: string;
  /** For a file outside the folder, the file in it that led there. */
  readonly from?: string | undefined;
  readonly line: number;
  readonly column: number;
}

const PLACES_KEPT = 100;
const SAME_PLACE_LINES = 4;

function near(one: Place | undefined, two: Place): boolean {
  return one?.path === two.path && Math.abs(one.line - two.line) < SAME_PLACE_LINES;
}

/** Where the user was in this window's files before going somewhere else. */
export function createPlaces() {
  let behind: readonly Place[] = [];
  let ahead: readonly Place[] = [];

  const put = (places: readonly Place[], place: Place | undefined): readonly Place[] =>
    place === undefined
      ? places
      : [...(near(places.at(-1), place) ? places.slice(0, -1) : places), place].slice(-PLACES_KEPT);

  const last = (places: readonly Place[], here: Place | undefined): number =>
    places.findLastIndex((place) => here === undefined || !near(here, place));

  return {
    leave: (here: Place | undefined): void => {
      if (here === undefined) return;
      behind = put(behind, here);
      ahead = [];
    },
    back: (here: Place | undefined): Place | undefined => {
      const at = last(behind, here);
      const place = behind[at];

      if (place === undefined) return undefined;
      behind = behind.slice(0, at);
      ahead = put(ahead, here);

      return place;
    },
    forward: (here: Place | undefined): Place | undefined => {
      const at = last(ahead, here);
      const place = ahead[at];

      if (place === undefined) return undefined;
      ahead = ahead.slice(0, at);
      behind = put(behind, here);

      return place;
    },
    moved: (from: string, to: string): void => {
      const follow = (place: Place): Place =>
        place.path === from || place.path.startsWith(`${from}/`)
          ? { ...place, path: `${to}${place.path.slice(from.length)}` }
          : place;

      behind = behind.map(follow);
      ahead = ahead.map(follow);
    },
  };
}

/** The places of a window whose file in front is `path`, with its caret at `cursorSlot`. */
export function usePlaces(
  path: string | null,
  cursorSlot: string | undefined,
  from: string | undefined,
) {
  const [places] = useState(createPlaces);

  const here = (): Place | undefined => {
    if (path === null || cursorSlot === undefined) return undefined;
    const { line = 1, column = 1 } = cursorStore.get(cursorSlot) ?? {};

    return { path, from, line, column };
  };

  return {
    leave: () => places.leave(here()),
    back: () => places.back(here()),
    forward: () => places.forward(here()),
    moved: places.moved,
  };
}
