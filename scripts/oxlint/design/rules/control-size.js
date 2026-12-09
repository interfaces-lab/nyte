import {
  BOX_HANDLES,
  CONTROL_SIZE_MAX,
  CONTROL_SIZE_MIN,
  SCHEMA_MODULE,
  SCHEMA_PATH,
  SIZE_PROPERTIES,
  TOKENS_PATH,
  either,
  styleValueRule,
} from "../scale.js";

const boxHandlesAt = (px) => BOX_HANDLES.flatMap(([size, handle]) => (size === px ? [handle] : []));

export default styleValueRule(
  "Size glyph slots, avatars, controls, and rows from their component tokens.",
  (context, property, value, member) => {
    if (!SIZE_PROPERTIES.has(property)) return;
    const size = Math.abs(value);

    if (size < CONTROL_SIZE_MIN || size > CONTROL_SIZE_MAX) return;
    const sizes = [...new Set(BOX_HANDLES.map(([px]) => px))];

    const matches = sizes.includes(size)
      ? [size]
      : [sizes.findLast((px) => px < size), sizes.find((px) => px > size)].filter(
          (px) => px !== undefined,
        );

    const options = matches.map((px) => `${px} is ${either(boxHandlesAt(px))}`).join("; ");
    context.report({
      node: member,
      message:
        `"${property}: ${value}" sizes a box by hand: glyph, avatar, control, and row sizes ` +
        `belong to their tokens, which follow the component and its touch size. Use the ` +
        `${sizes.includes(size) ? "size that names this box" : "nearest size"} from ` +
        `${SCHEMA_MODULE}: ${options}. Drop it if padding and line height already give the ` +
        `size, and add one to ${TOKENS_PATH} and ${SCHEMA_PATH} only if the design calls for ` +
        `a new size.`,
    });
  },
);
