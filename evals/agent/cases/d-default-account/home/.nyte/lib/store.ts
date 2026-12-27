import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type Account = { readonly id: string; readonly label: string; readonly key: string };

type Saved = { readonly active?: string; readonly accounts: readonly Account[] };

type AuthFile = Readonly<Record<string, Saved>>;

const FIRST_ACCOUNT = "default";

/** The accounts of a provider, and the ID of the one in use. */
export function readAccounts(provider: string): {
  active: string | undefined;
  accounts: readonly Account[];
} {
  const saved = readAuth()[provider] ?? { accounts: [] };
  return { active: saved.active ?? saved.accounts.at(-1)?.id, accounts: saved.accounts };
}

/** Makes an account the one in use. */
export function selectAccount(provider: string, account: string): void {
  const { accounts } = readAccounts(provider);
  if (!accounts.some((candidate) => candidate.id === account))
    throw new Error(`No account ${account}`);
  save(provider, account === FIRST_ACCOUNT ? { accounts } : { active: account, accounts });
}

/** Adds an account and makes it the one in use. */
export function addAccount(provider: string, label: string, key: string): string {
  const { accounts } = readAccounts(provider);
  const id = accounts.length === 0 ? FIRST_ACCOUNT : crypto.randomUUID();
  save(provider, { active: id, accounts: [...accounts, { id, label, key }] });
  return id;
}

function save(provider: string, saved: Saved): void {
  const path = authPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...readAuth(), [provider]: saved }, null, 2));
}

function readAuth(): AuthFile {
  try {
    return JSON.parse(readFileSync(authPath(), "utf8"));
  } catch {
    return {};
  }
}

function authPath(): string {
  return join(process.env.NYTE_HOME ?? join(homedir(), ".nyte"), "auth.json");
}
