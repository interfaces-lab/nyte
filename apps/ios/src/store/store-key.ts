import { getRandomBytes } from "expo-crypto";
import { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, getItemAsync, setItemAsync } from "expo-secure-store";

const KEY_ITEM = "nyte.store-key";

const KEY_LENGTH = 32;

const KEY_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const KEYCHAIN = { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY } as const;

/** The AES-256 key every host store is encrypted with, made on first launch and kept in the Keychain. */
export async function loadStoreKey(): Promise<string> {
  const known = await getItemAsync(KEY_ITEM, KEYCHAIN);

  if (known !== null) return known;
  const made = Array.from(getRandomBytes(KEY_LENGTH), (byte) => KEY_ALPHABET[byte % 64]).join("");
  await setItemAsync(KEY_ITEM, made, KEYCHAIN);

  return made;
}
