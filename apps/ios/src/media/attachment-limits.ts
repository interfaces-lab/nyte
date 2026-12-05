/**
 * The most attachments one message carries, photos and files together. The host keeps each one as
 * its own blob, so this bounds the strip and one turn's images, not a request budget.
 */
export const MAX_ATTACHMENTS = 10;

/**
 * The most bytes one attachment may hold: the host's upload limit, `proto.MaxUploadBytes` in the
 * server, checked as the data lane reads the body.
 */
export const MAX_FILE_BYTES = 8 * 1024 * 1024;

/** How many more attachments fit beside `photos` photos and `files` files, staged or on their way. */
export function attachmentRoom(counts: { photos: number; files: number }): number {
  return Math.max(MAX_ATTACHMENTS - counts.photos - counts.files, 0);
}

/** Why a picked file can't be attached, or nothing when it can. */
export function fileRefusal(file: { name: string; size: number }): string | undefined {
  if (file.size === 0) return `${file.name} is empty.`;

  if (file.size > MAX_FILE_BYTES) {
    return `${file.name} is over ${formatBytes(MAX_FILE_BYTES)}, the most a file can be.`;
  }

  return undefined;
}

/** Why a video can't be attached: even its smallest export is over the upload limit. */
export function videoRefusal(name: string): string {
  return `${name} is over ${formatBytes(MAX_FILE_BYTES)} even at a lower quality, the most a file can be.`;
}

/**
 * What went wrong with a paste or a drop, or nothing when every item was attached: items past the
 * room left (`skipped`) and items that couldn't be read (`failed`).
 */
export function intakeRefusal(intake: { skipped: number; failed: number }): string | undefined {
  if (intake.skipped > 0) {
    const left =
      intake.skipped === 1 ? "1 wasn't added" : `${String(intake.skipped)} weren't added`;

    return `A message carries up to ${String(MAX_ATTACHMENTS)} attachments, so ${left}.`;
  }

  if (intake.failed > 0) {
    return intake.failed === 1
      ? "Couldn't attach one of the items."
      : `Couldn't attach ${String(intake.failed)} of the items.`;
  }

  return undefined;
}

/** A byte count as a file chip shows it: `812 bytes`, `14 KB`, `2.4 MB`. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} bytes`;

  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  const megabytes = bytes / (1024 * 1024);

  return `${megabytes >= 10 || Number.isInteger(megabytes) ? String(Math.round(megabytes)) : megabytes.toFixed(1)} MB`;
}
