export type Row = { readonly date: string; readonly payee: string; readonly cents: number };

const LINE = /^(\d{4}-\d{2}-\d{2}),([^,]*),(-?\d+)\.(\d{2})$/;

/** Reads one line of a bank's CSV export, or nothing when it isn't a payment. */
export function readRow(line: string): Row | undefined {
  const match = LINE.exec(line);
  if (match === null) return undefined;
  const [, date = "", payee = "", whole = "0", part = "0"] = match;
  const sign = whole.startsWith("-") ? -1 : 1;
  return { date, payee: payee.trim(), cents: Number(whole) * 100 + sign * Number(part) };
}
