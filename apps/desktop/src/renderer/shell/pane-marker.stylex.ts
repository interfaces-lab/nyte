import { defineMarker } from "@stylexjs/stylex";

/** Marks a pane's host, so the pane's chrome can style itself by the host's `data-focused` and hover. */
export const paneHost = defineMarker();
