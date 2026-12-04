import { requireNativeModule } from "expo";

/** Quick Look for a file this app writes, and the Files picker. */
export const quickLook = requireNativeModule<{
  /** Makes an empty file named `name` to fill with `appendFile` and show with `preview`. It replaces the file made before it. */
  createFile(name: string): string;
  appendFile(path: string, bytes: Uint8Array): Promise<void>;
  /** Shows the file in Quick Look, which offers Share and Save to Files. Resolves when it closes, after deleting the file. */
  preview(path: string): Promise<void>;
  /** Shows the Files picker for up to `limit` images and resolves with the URIs of their copies in this app's temporary folder, or none when cancelled. */
  pickFiles(limit: number): Promise<readonly string[]>;
}>("NyteQuickLook");
