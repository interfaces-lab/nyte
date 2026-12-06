/** A stored download: the body as it arrived, and its ETag for asking whether it changed. */
export interface ModelsStoreEntry {
  /** Readers check its shape again on load. */
  data: unknown;
  etag?: string;
}

export interface ModelsStoreOperationOptions {
  signal?: AbortSignal;
}

/**
 * Where the last good copy of Nyte's catalog rests between runs. Keys are
 * opaque strings. The host injects it; the server's store backs it.
 */
export interface ModelsStore {
  read(key: string, options?: ModelsStoreOperationOptions): Promise<ModelsStoreEntry | undefined>;
  write(key: string, entry: ModelsStoreEntry, options?: ModelsStoreOperationOptions): Promise<void>;
}

export class InMemoryModelsStore implements ModelsStore {
  private readonly entries = new Map<string, ModelsStoreEntry>();

  async read(
    key: string,
    options?: ModelsStoreOperationOptions,
  ): Promise<ModelsStoreEntry | undefined> {
    options?.signal?.throwIfAborted();
    const entry = this.entries.get(key);

    return entry ? structuredClone(entry) : undefined;
  }

  async write(
    key: string,
    entry: ModelsStoreEntry,
    options?: ModelsStoreOperationOptions,
  ): Promise<void> {
    options?.signal?.throwIfAborted();
    this.entries.set(key, structuredClone(entry));
  }
}
