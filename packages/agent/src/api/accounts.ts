import { ServerError } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import { nonEmpty, num, parseJson, record, records, str } from "../read.ts";

export type Credential =
  | { readonly type: "api_key"; readonly key: string }
  | {
      readonly type: "oauth";
      readonly access: string;
      readonly refresh: string;
      readonly expires: number;
      readonly accountId?: string;
    };

export interface Account {
  readonly id: string;
  readonly label: string;
  readonly credential: Credential;
}

export interface Accounts {
  readonly active: string | null;
  readonly accounts: readonly Account[];
}

const CREDENTIALS_BLOB_NAME = "credentials";
const MAX_WRITE_ATTEMPTS = 5;

function parseCredential(value: unknown): Credential | undefined {
  const raw = record(value);
  if (raw?.["type"] === "api_key") {
    const key = nonEmpty(raw["key"]);
    return key === undefined ? undefined : { type: "api_key", key };
  }
  const access = str(raw?.["access"]);
  const refresh = str(raw?.["refresh"]);
  if (raw?.["type"] !== "oauth" || access === undefined || refresh === undefined) {
    return undefined;
  }
  return {
    type: "oauth",
    access,
    refresh,
    expires: num(raw["expires"]) ?? 0,
    accountId: str(raw["accountId"]),
  };
}

function parseAccounts(value: unknown): Accounts | undefined {
  const raw = record(value);
  if (raw === undefined) return undefined;
  const accounts = records(raw["accounts"]).flatMap((account): Account[] => {
    const id = str(account["id"]);
    const credential = parseCredential(account["credential"]);
    return id === undefined || credential === undefined
      ? []
      : [{ id, label: str(account["label"]) ?? id, credential }];
  });
  const active = str(raw["active"]);
  return accounts.length === 0
    ? undefined
    : {
        active: accounts.some((account) => account.id === active) ? (active ?? null) : null,
        accounts,
      };
}

export function accountStore(link: Link) {
  let writeQueue = Promise.resolve();
  const readCredentialsBlob = async (
    signal?: AbortSignal,
  ): Promise<{ readonly providers: Record<string, Accounts>; readonly version: string }> => {
    const server = await link.server(signal);
    const blob = await server.call("blobs.read", { name: CREDENTIALS_BLOB_NAME }, { signal });
    const providers: Record<string, Accounts> = {};
    for (const [provider, value] of Object.entries(
      blob.value === undefined ? {} : (parseJson(blob.value) ?? {}),
    )) {
      const accounts = parseAccounts(value);
      if (accounts !== undefined) providers[provider] = accounts;
    }
    return { providers, version: blob.version ?? "absent" };
  };

  return {
    async read(provider: string, signal?: AbortSignal): Promise<Accounts | undefined> {
      return (await readCredentialsBlob(signal)).providers[provider];
    },
    async all(signal?: AbortSignal): Promise<Readonly<Record<string, Accounts>>> {
      return (await readCredentialsBlob(signal)).providers;
    },
    change(
      provider: string,
      update: (
        current: Accounts | undefined,
      ) => Promise<Accounts | undefined> | Accounts | undefined,
      signal?: AbortSignal,
    ): Promise<Accounts | undefined> {
      const written = writeQueue.then(async () => {
        for (let attempt = 1; ; attempt += 1) {
          const snapshot = await readCredentialsBlob(signal);
          const current = snapshot.providers[provider];
          const next = await update(current);
          if (next === undefined) return current;
          if (next.accounts.length === 0) delete snapshot.providers[provider];
          else snapshot.providers[provider] = next;
          const server = await link.server(signal);
          try {
            await server.call("blobs.write", {
              name: CREDENTIALS_BLOB_NAME,
              value: JSON.stringify(snapshot.providers),
              expect: snapshot.version,
            });
            return next.accounts.length === 0 ? undefined : next;
          } catch (error) {
            const isConflict = error instanceof ServerError && error.code === "conflict";
            if (!isConflict || attempt === MAX_WRITE_ATTEMPTS) throw error;
          }
        }
      });
      writeQueue = written.then(
        () => undefined,
        () => undefined,
      );
      return written;
    },
  };
}

export function activeAccount(accounts: Accounts | undefined): Account | undefined {
  const entries = accounts?.accounts;
  return (
    entries?.find((account) => account.id === accounts?.active) ??
    (entries?.length === 1 ? entries[0] : undefined)
  );
}
