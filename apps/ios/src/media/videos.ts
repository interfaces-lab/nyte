/** Whether a file is a video, which the composer exports smaller before it stages it. */
export function needsVideoExport(mime: string): boolean {
  return mime.startsWith("video/");
}

/** How long a video runs, as its tile and chip show it: `0:07`, `12:30`, `1:02:05`. */
export function formatDuration(seconds: number): string {
  const total = Math.max(Math.round(seconds), 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");

  if (hours === 0) return `${String(minutes)}:${rest}`;

  return `${String(hours)}:${String(minutes).padStart(2, "0")}:${rest}`;
}

/** How long a video runs, as VoiceOver reads it: `7 seconds`, `2 minutes 5 seconds`. */
export function spokenDuration(seconds: number): string {
  const total = Math.max(Math.round(seconds), 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;

  const parts = [
    hours > 0 ? unit(hours, "hour") : undefined,
    minutes > 0 ? unit(minutes, "minute") : undefined,
    rest > 0 || total === 0 ? unit(rest, "second") : undefined,
  ];

  return parts.filter((part) => part !== undefined).join(" ");
}

function unit(count: number, name: string): string {
  return `${String(count)} ${name}${count === 1 ? "" : "s"}`;
}
