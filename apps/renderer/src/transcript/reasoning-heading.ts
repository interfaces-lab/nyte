const HEADING = /^(?:\*\*(.+?)\*\*|#{1,6}\s+(.+))$/u;

function readHeading(line: string): string | undefined {
  const match = HEADING.exec(line);

  return (match?.[1] ?? match?.[2])?.trim();
}

export function reasoningHeading(text: string): {
  readonly title: string | undefined;
  readonly body: string;
} {
  let title: string | undefined;
  let headings = 0;
  let hasBody = false;

  for (const line of text.split("\n")) {
    const trimmed = line.trim();

    if (trimmed === "") continue;
    const heading = readHeading(trimmed);

    if (heading === undefined || heading === "") {
      hasBody = true;
      continue;
    }

    title = heading;
    headings += 1;
  }

  if (!hasBody) return { title, body: "" };

  if (headings !== 1) return { title, body: text };
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.trim() !== "");

  return {
    title,
    body:
      readHeading(lines[first]?.trim() ?? "") === undefined
        ? text
        : lines
            .slice(first + 1)
            .join("\n")
            .trimStart(),
  };
}
