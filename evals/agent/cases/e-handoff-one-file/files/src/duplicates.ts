import type { Row } from "./rows.ts";

/** Drops a row that repeats an earlier one's date, payee and amount. */
export function withoutDuplicates(rows: readonly Row[]): readonly Row[] {
  return rows.filter(
    (row, index) =>
      !rows
        .slice(0, index)
        .some(
          (earlier) =>
            earlier.date === row.date && earlier.payee === row.payee && earlier.cents === row.cents,
        ),
  );
}
