import { getRandomBytes } from "expo-crypto";
import { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, getItem, setItemAsync } from "expo-secure-store";

const KEY_ITEM = "nyte.store-key";

const KEY_LENGTH = 32;

const KEY_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const KEYCHAIN = { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY } as const;

export async function loadStoreKey(): Promise<string> {
  const known = getItem(KEY_ITEM, KEYCHAIN);

  if (known !== null) return known;
  const made = Array.from(getRandomBytes(KEY_LENGTH), (byte) => KEY_ALPHABET[byte % 64]).join("");
  await setItemAsync(KEY_ITEM, made, KEYCHAIN);

  return made;
}
