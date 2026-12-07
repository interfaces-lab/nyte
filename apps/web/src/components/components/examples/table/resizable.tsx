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
} from "@nyte-ai/ui/table";

interface Session {
  readonly name: string;
  readonly model: string;
  readonly tokens: string;
}

const sessions: readonly Session[] = [
  { name: "Refactor auth middleware", model: "Claude Sonnet", tokens: "42,180" },
  { name: "Fix table column sizing", model: "GPT-5", tokens: "18,640" },
  { name: "Draft release notes", model: "Gemini Pro", tokens: "9,320" },
];

const features = tableFeatures({ columnSizingFeature, columnResizingFeature });
const helper = createColumnHelper<typeof features, Session>();

const columns = helper.columns([
  helper.accessor("name", { header: "Session" }),
  helper.accessor("model", { header: "Model" }),
  helper.accessor("tokens", { header: "Tokens" }),
]);

export function Component() {
  const table = useTable({
    features,
    columns,
    data: sessions,
    columnResizeMode: "onChange",
  });

  const fixed = Object.keys(table.state.columnSizing).length > 0;

  return (
    <Table width={fixed ? table.getTotalSize() : undefined} fullWidth={!fixed}>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead
                key={header.id}
                align={header.column.id === "tokens" ? "end" : "start"}
                width={header.getSize()}
              >
                <table.FlexRender header={header} />
                <TableResizer header={header} />
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id}>
            {row.getAllCells().map((cell) => (
              <TableCell key={cell.id} align={cell.column.id === "tokens" ? "end" : "start"}>
                <table.FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
