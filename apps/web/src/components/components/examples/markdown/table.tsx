import { MarkdownTable } from "@nyte-ai/ui/markdown";
import type { MarkdownRow } from "@nyte-ai/ui/markdown";

const HEAD: MarkdownRow = [
  { html: "Command", align: "start" },
  { html: "What it does", align: "start" },
];

const ROWS: readonly MarkdownRow[] = [
  [
    { html: "<code>pnpm check</code>", align: "start" },
    { html: "Formats, lints and typechecks", align: "start" },
  ],
  [
    { html: "<code>pnpm test</code>", align: "start" },
    { html: "Runs the tests", align: "start" },
  ],
];

export function Component() {
  return <MarkdownTable head={HEAD} rows={ROWS} />;
}
