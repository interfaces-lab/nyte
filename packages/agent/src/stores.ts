import { readCredentialAccounts } from "@nyte-ai/ai";
import type {
  CredentialAccounts,
  CredentialStore,
  ModelsStore,
  ModelsStoreEntry,
} from "@nyte-ai/ai";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Link } from "./link.ts";

const CREDENTIALS = "credentials";

const WRITE_ATTEMPTS = 5;

interface Held {
  readonly providers: Record<string, CredentialAccounts>;
  readonly versionOrAbsent: string;
}

/**
 * Keeps every provider's accounts in the server's store, as one blob only the engine can read. A
 * change is written against the version it was made from, and made again from the newer one when
 * another writer got there first, so a token refreshed twice at once is never lost.
 */
export function serverCredentialStore(link: Link): CredentialStore {
  let writes = Promise.resolve();
  let inFlightRead: Promise<Held> | undefined;

  const readFresh = async (signal?: AbortSignal): Promise<Held> => {
    const server = await link.server(signal);
    const blob = await server.call("blobs.read", { name: CREDENTIALS }, { signal });
    const providers: Record<string, CredentialAccounts> = {};

    if (blob.value !== undefined) {
      const stored: unknown = JSON.parse(blob.value);

      if (typeof stored === "object" && stored !== null) {
        for (const [providerId, value] of Object.entries(stored)) {
          const accounts = readCredentialAccounts(value);

          if (accounts !== undefined) providers[providerId] = accounts;
        }
      }
    }

    return { providers, versionOrAbsent: blob.version ?? "absent" };
  };

  const hold = (signal?: AbortSignal): Promise<Held> => {
    if (signal !== undefined) return readFresh(signal);

    inFlightRead ??= readFresh().finally(() => {
      inFlightRead = undefined;
    });

    return inFlightRead;
  };

  const modify: CredentialStore["modify"] = (providerId, change, options) => {
    const signal = options?.signal;

    const written = writes.then(async () => {
      for (let attempt = 1; ; attempt += 1) {
        const held = await hold(signal);
        const current = held.providers[providerId];
        const next = await change(current);

        if (next === undefined) return current;

        const { [providerId]: _replaced, ...others } = held.providers;
        const providers = next.accounts.length === 0 ? others : { ...others, [providerId]: next };
        const server = await link.server();

        try {
          await server.call("blobs.write", {
            name: CREDENTIALS,
            value: JSON.stringify(providers),
            expect: held.versionOrAbsent,
          });

          return next;
        } catch (error) {
          const stale = error instanceof ServerError && error.code === "conflict";

          if (!stale || attempt === WRITE_ATTEMPTS) throw error;
        }
      }
    });

    writes = written.then(
      () => undefined,
      () => undefined,
    );

    return written;
  };

  return {
    modify,

    async read(providerId, options) {
      return (await hold(options?.signal)).providers[providerId];
    },

    async list(options) {
      const { providers } = await hold(options?.signal);

      return Object.entries(providers).flatMap(([providerId, stored]) =>
        stored.accounts.map((account) => ({
          providerId,
          id: account.id,
          label: account.label,
          type: account.credential.type,
          active: stored.active === account.id,
        })),
      );
    },

    async delete(providerId, options) {
      await modify(providerId, async () => ({ active: null, accounts: [] }), options);
    },
  };
}

/** Keeps the last good copy of a download, such as the model catalog, in the server's store. */
export function serverModelsStore(link: Link): ModelsStore {
  return {
    async read(key, options) {
      const server = await link.server(options?.signal);
      const blob = await server.call("blobs.read", { name: `models/${key}` }, options);

      if (blob.value === undefined) return undefined;
      const entry: ModelsStoreEntry = JSON.parse(blob.value);

      return entry;
    },

    async write(key, entry, options) {
      const server = await link.server(options?.signal);

      await server.call(
        "blobs.write",
        { name: `models/${key}`, value: JSON.stringify(entry) },
        options,
      );
    },
  };
}
