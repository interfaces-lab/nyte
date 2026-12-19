import {
  columnResizingFeature,
  columnSizingFeature,
  createColumnHelper,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableResizer,
  TableRow,
  tableFeatures,
  useTable,
} from "../table.tsx";
import type { ReactElement } from "react";

/** One cell of a {@linkcode MarkdownTable}: its content as HTML and how it aligns. */
export interface MarkdownCell {
  /** The cell's content, as HTML that Markdown has already drawn and styled. */
  readonly html: string;
  /** How the cell's content lines up in its column. */
  readonly align: "start" | "center" | "end";
}

/** One row of a {@linkcode MarkdownTable}, a cell per column. */
export type MarkdownRow = readonly MarkdownCell[];

const features = tableFeatures({ columnSizingFeature, columnResizingFeature });

const helper = createColumnHelper<typeof features, MarkdownRow>();

/** A table from Markdown, with columns people can resize by dragging their edges. */
export function MarkdownTable({
  head,
  rows,
}: {
  readonly head: MarkdownRow;
  readonly rows: readonly MarkdownRow[];
}): ReactElement {
  const columns = helper.columns(head.map((_, index) => helper.display({ id: String(index) })));

  const table = useTable({
    features,
    columns,
    data: rows,
    columnResizeMode: "onChange",
    defaultColumn: { minSize: 48 },
  });

  const fixed = Object.keys(table.state.columnSizing).length > 0;

  return (
    <Table width={fixed ? table.getTotalSize() : undefined}>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead key={header.id} align={head[header.index]?.align} width={header.getSize()}>
                <Html html={head[header.index]?.html ?? ""} />
                <TableResizer header={header} />
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id}>
            {row.getAllCells().map((cell, index) => (
              <TableCell key={cell.id} align={row.original[index]?.align}>
                <Html html={row.original[index]?.html ?? ""} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Html({ html }: { readonly html: string }): ReactElement {
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}
