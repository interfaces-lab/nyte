export const MAX_ATTACHMENTS = 10;

export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export function attachmentRoom(counts: { photos: number; files: number }): number {
  return Math.max(MAX_ATTACHMENTS - counts.photos - counts.files, 0);
}

export function fileRefusal(file: { name: string; size: number }): string | undefined {
  if (file.size === 0) return `${file.name} is empty.`;

  if (file.size > MAX_FILE_BYTES) {
    return `${file.name} is over ${formatBytes(MAX_FILE_BYTES)}, the most a file can be.`;
  }

  return undefined;
}

export function videoRefusal(name: string): string {
  return `${name} is over ${formatBytes(MAX_FILE_BYTES)} even at a lower quality, the most a file can be.`;
}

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

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} bytes`;

  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  const megabytes = bytes / (1024 * 1024);

  return `${megabytes >= 10 || Number.isInteger(megabytes) ? String(Math.round(megabytes)) : megabytes.toFixed(1)} MB`;
}
