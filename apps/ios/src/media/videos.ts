export function needsVideoExport(mime: string): boolean {
  return mime.startsWith("video/");
}

export function formatDuration(seconds: number): string {
  const total = Math.max(Math.round(seconds), 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");

  if (hours === 0) return `${String(minutes)}:${rest}`;

  return `${String(hours)}:${String(minutes).padStart(2, "0")}:${rest}`;
}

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
