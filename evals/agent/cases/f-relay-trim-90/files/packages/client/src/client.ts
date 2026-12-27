/** What every method of the new server answers with: its rows now, and again on each change. */
export interface Watch<Row> {
  readonly rows: readonly Row[];
  readonly error: string | null;
}

/** The new server's client, shared with the desktop app. It reconnects and catches up by itself. */
export interface Client {
  watch<Row>(method: string, onChange: (watch: Watch<Row>) => void): () => void;
  call(method: string, params: Readonly<Record<string, unknown>>): Promise<void>;
}
