import { Card } from "@nyte-ai/ui/card";
import { Table, TableBody, TableCell, TableRow } from "@nyte-ai/ui/table";
import { create } from "@stylexjs/stylex";

const MODELS = [
  { name: "Sonnet", cost: "$12.40" },
  { name: "Haiku", cost: "$1.85" },
  { name: "Opus", cost: "$31.02" },
];

export function Component() {
  return (
    <Card title="Cost by model" padding={0} xstyle={styles.root}>
      <Table variant="plain">
        <TableBody>
          {MODELS.map((model) => (
            <TableRow key={model.name}>
              <TableCell>{model.name}</TableCell>
              <TableCell align="end">{model.cost}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

const styles = create({ root: { width: "100%", maxWidth: 360 } });
