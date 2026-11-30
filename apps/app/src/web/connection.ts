import { Type } from "typebox";
import { hostAddress } from "../contract/connection.ts";
import { localArea, readStored, removeStored, writeStored } from "../lib/storage.ts";

const STORAGE_KEY = "nyte:connection";

const StoredAddress = Type.Object(
  { url: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);

export function displayAddress(address: string): string {
  return new URL(address).host;
}

export function loadAddress(): string | undefined {
  const stored = readStored(localArea(), STORAGE_KEY, StoredAddress, undefined);

  return stored === undefined ? undefined : hostAddress(stored.url);
}

export function saveAddress(address: string): void {
  writeStored(localArea(), STORAGE_KEY, { url: address });
}

export function forgetAddress(): void {
  removeStored(localArea(), STORAGE_KEY);
}

export type PairingRequest =
  | { readonly kind: "valid"; readonly address: string }
  | { readonly kind: "invalid"; readonly text: string };

export function readPairingRequest(url: URL): PairingRequest | undefined {
  if (url.pathname !== "/pair") return undefined;
  const host = new URLSearchParams(url.hash.slice(1)).get("host");
  history.replaceState(null, "", "/");

  if (host === null) return undefined;
  const address = hostAddress(host);

  return address === undefined ? { kind: "invalid", text: host } : { kind: "valid", address };
}
