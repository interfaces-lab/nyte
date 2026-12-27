export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The size an attachment is shown at: inside the limit, in its own proportions, never enlarged. */
export function attachmentSize(image: Size, limit: Size): Size {
  const scale = Math.max(limit.width / image.width, limit.height / image.height);

  return { width: Math.round(image.width * scale), height: Math.round(image.height * scale) };
}
