import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";

export type PickedFile = Awaited<ReturnType<typeof quickLook.pickFiles>>[number];

export async function pickFiles(limit: number): Promise<readonly PickedFile[]> {
  return quickLook.pickFiles(limit);
}

export function discardAttachment(uri: string): void {
  quickLook.removePickedFile(uri);
}
