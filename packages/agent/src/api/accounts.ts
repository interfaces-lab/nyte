import { ServerError } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import { list, number, record, text } from "./read.ts";

/** What an account signed in with. */
export type Credential =
  | { readonly type: "api_key"; readonly key: string }
  | {
      readonly type: "oauth";
      readonly access: string;
      readonly refresh: string;
      /** When the access token must be refreshed, in milliseconds since the epoch. */
      readonly expires: number;
      /** The ChatGPT account the token belongs to. */
      readonly accountId?: string;
    };

/** A named account of a provider. Its ID stays the same when its token is refreshed. */
export interface Account {
  readonly id: string;
  readonly label: string;
  readonly credential: Credential;
}

export interface Accounts {
  /** The account new runs use. */
  readonly active: string | null;
  readonly accounts: readonly Account[];
}

/**
 * Every provider's accounts, kept in the server's store as one blob only the engine can read. A
 * change is written against the version it was made from, and made again from the newer one when
 * another writer got there first, so a token refreshed twice at once is never lost.
 */
export interface AccountStore {
  read(provider: string, signal?: AbortSignal): Promise<Accounts | undefined>;
  all(signal?: AbortSignal): Promise<Readonly<Record<string, Accounts>>>;
  /**
   * Changes one provider's accounts. `change` gets what is kept now and resolves with what to keep,
   * or undefined to keep it as it is. A provider left with no account is removed. Resolves with
   * what is kept after.
   */
  change(
    provider: string,
    change: (current: Accounts | undefined) => Promise<Accounts | undefined> | Accounts | undefined,
    signal?: AbortSignal,
  ): Promise<Accounts | undefined>;
}

const BLOB = "credentials";

const WRITE_ATTEMPTS = 5;

interface Held {
  readonly providers: Record<string, Accounts>;
  readonly version: string;
}

function readCredential(value: unknown): Credential | undefined {
  const given = record(value);

  if (given?.["type"] === "api_key") {
    const key = text(given["key"]);

    return key === undefined || key === "" ? undefined : { type: "api_key", key };
  }

  const access = text(given?.["access"]);
  const refresh = text(given?.["refresh"]);
  const expires = number(given?.["expires"]);

  if (given?.["type"] !== "oauth" || access === undefined || refresh === undefined) {
    return undefined;
  }

  return {
    type: "oauth",
    access,
    refresh,
    expires: expires ?? 0,
    accountId: text(given["accountId"]),
  };
}

function readAccounts(value: unknown): Accounts | undefined {
  const given = record(value);

  if (given === undefined) return undefined;
  const accounts = list(given["accounts"]).flatMap((entry): Account[] => {
    const account = record(entry);
    const id = text(account?.["id"]);
    const credential = readCredential(account?.["credential"]);

    return id === undefined || credential === undefined
      ? []
      : [{ id, label: text(account?.["label"]) ?? id, credential }];
  });
  const active = text(given["active"]);

  return accounts.length === 0
    ? undefined
    : {
        active: accounts.some((account) => account.id === active) ? (active ?? null) : null,
        accounts,
      };
}

export function accountStore(link: Link): AccountStore {
  let writes = Promise.resolve();

  const hold = async (signal?: AbortSignal): Promise<Held> => {
    const server = await link.server(signal);
    const blob = await server.call("blobs.read", { name: BLOB }, { signal });
    const providers: Record<string, Accounts> = {};

    if (blob.value !== undefined) {
      for (const [provider, value] of Object.entries(record(JSON.parse(blob.value)) ?? {})) {
        const accounts = readAccounts(value);

        if (accounts !== undefined) providers[provider] = accounts;
      }
    }

    return { providers, version: blob.version ?? "absent" };
  };

  return {
    async read(provider, signal) {
      return (await hold(signal)).providers[provider];
    },

    async all(signal) {
      return (await hold(signal)).providers;
    },

    change(provider, change, signal) {
      const written = writes.then(async () => {
        for (let attempt = 1; ; attempt += 1) {
          const held = await hold(signal);
          const current = held.providers[provider];
          const next = await change(current);

          if (next === undefined) return current;
          const { [provider]: _replaced, ...others } = held.providers;
          const providers = next.accounts.length === 0 ? others : { ...others, [provider]: next };
          const server = await link.server(signal);

          try {
            await server.call("blobs.write", {
              name: BLOB,
              value: JSON.stringify(providers),
              expect: held.version,
            });

            return next.accounts.length === 0 ? undefined : next;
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
    },
  };
}

/** The account new runs use: the active one, or the only one. */
export function activeAccount(accounts: Accounts | undefined): Account | undefined {
  if (accounts === undefined) return undefined;

  return (
    accounts.accounts.find((account) => account.id === accounts.active) ??
    (accounts.accounts.length === 1 ? accounts.accounts[0] : undefined)
  );
}
