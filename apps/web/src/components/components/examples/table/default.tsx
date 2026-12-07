import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@nyte-ai/ui/table";

const sessions = [
  {
    name: "Refactor auth middleware",
    status: "Running",
    turns: "14",
    updated: "2m ago",
  },
  {
    name: "Fix table column sizing",
    status: "Waiting",
    turns: "9",
    updated: "18m ago",
  },
  {
    name: "Draft release notes for v0.18",
    status: "Idle",
    turns: "6",
    updated: "3h ago",
  },
  {
    name: "Audit sidebar keyboard navigation",
    status: "Archived",
    turns: "22",
    updated: "2d ago",
  },
] as const;

export function Component() {
  return (
    <Table fullWidth>
      <TableHeader>
        <TableRow>
          <TableHead>Session</TableHead>
          <TableHead>Status</TableHead>
          <TableHead align="end">Turns</TableHead>
          <TableHead align="end">Updated</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sessions.map((session) => (
          <TableRow key={session.name} interactive>
            <TableCell>{session.name}</TableCell>
            <TableCell tone="secondary">{session.status}</TableCell>
            <TableCell align="end">{session.turns}</TableCell>
            <TableCell align="end" tone="secondary">
              {session.updated}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
