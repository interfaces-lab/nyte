import { defineMarker } from "@stylexjs/stylex";

export const selectTrigger = defineMarker();

export const selectItem = defineMarker();

/** Marks a `SelectGroup`, so the separator at the top of the first shown group hides. */
export const selectGroup = defineMarker();
