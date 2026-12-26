import type { IdChat, IdEntry } from "@nyte-ai/sdk/server";

const FNV_OFFSET = 0x6c_62_27_2e_07_bb_01_42_62_b8_21_75_62_95_c5_8dn;

const FNV_PRIME = 0x1_00_00_00_00_00_00_00_00_00_01_3bn;

function sameUuid(parts: readonly unknown[]): string {
  let hash = FNV_OFFSET;

  for (const byte of new TextEncoder().encode(JSON.stringify(parts))) {
    hash = BigInt.asUintN(128, (hash ^ BigInt(byte)) * FNV_PRIME);
  }
  const hex = hash.toString(16).padStart(32, "0");
  const variant = ((Number.parseInt(hex.slice(16, 17), 16) % 4) + 8).toString(16);

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`;
}

/** The chat a New Chat's draft starts. A draft with nothing typed yet is no window's but this one's. */
export function draftChatId(owner: string, updatedAt = 0): IdChat {
  return `chat_${updatedAt === 0 ? crypto.randomUUID() : sameUuid(["chat", owner, updatedAt])}`;
}

/** The message a draft is sent as. Each change of a draft moves `updatedAt`, and so makes another. */
export function draftMessageId(
  owner: string,
  updatedAt: number | undefined,
  content: { readonly text: string; readonly files: readonly string[] },
): IdEntry {
  const uuid =
    updatedAt === undefined || updatedAt === 0
      ? crypto.randomUUID()
      : sameUuid(["message", owner, updatedAt, content.text, content.files]);

  return `entry_${uuid}`;
}
