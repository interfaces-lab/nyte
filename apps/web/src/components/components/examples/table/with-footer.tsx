import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@nyte-ai/ui/table";

const usage = [
  { model: "Claude Sonnet", sessions: "48", tokens: "1,204,880" },
  { model: "GPT-5", sessions: "21", tokens: "310,442" },
  { model: "Gemini Pro", sessions: "8", tokens: "96,015" },
] as const;

export function Component() {
  return (
    <Table fullWidth>
      <TableHeader>
        <TableRow>
          <TableHead>Model</TableHead>
          <TableHead align="end">Sessions</TableHead>
          <TableHead align="end">Tokens</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {usage.map((row) => (
          <TableRow key={row.model}>
            <TableCell>{row.model}</TableCell>
            <TableCell align="end">{row.sessions}</TableCell>
            <TableCell align="end">{row.tokens}</TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell>Total</TableCell>
          <TableCell align="end">77</TableCell>
          <TableCell align="end">1,611,337</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  );
}
