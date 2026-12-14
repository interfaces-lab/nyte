import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TablePath,
  TableRow,
} from "@nyte-ai/ui/table";

const files = [
  { path: "packages/sdk/src/server/api.gen.ts", commits: "46", changed: "Dec 12" },
  { path: "server/store/internal/db/queries.sql.go", commits: "21", changed: "Dec 12" },
  { path: "apps/desktop/src/renderer/settings/usage-tables.tsx", commits: "9", changed: "Dec 9" },
] as const;

export function Component() {
  return (
    <Table fullWidth variant="plain">
      <TableHeader>
        <TableRow>
          <TableHead>File</TableHead>
          <TableHead align="end">Commits</TableHead>
          <TableHead align="end">Last change</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {files.map((file) => (
          <TableRow key={file.path}>
            <TableCell>
              <TablePath path={file.path} />
            </TableCell>
            <TableCell align="end">{file.commits}</TableCell>
            <TableCell align="end" tone="secondary">
              {file.changed}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
