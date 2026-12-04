import { requireOptionalNativeModule } from "expo";

/** A file the Files picker copied into this app's temporary folder. */
export interface PickedFile {
  readonly uri: string;
  readonly name: string;
  readonly size: number;
  readonly mime: string | null;
}

/** Quick Look for a file this app writes, and the Files picker. Null in a build without the module. */
export const quickLook = requireOptionalNativeModule<{
  /** Makes an empty file named `name` to fill with `appendFile` and show with `preview`. It replaces the file made before it. */
  createFile(name: string): string;
  appendFile(path: string, bytes: Uint8Array): Promise<void>;
  /** Shows the file in Quick Look, which offers Share and Save to Files. Resolves when it closes, after deleting the file. */
  preview(path: string): Promise<void>;
  /** Shows the Files picker for up to `limit` files of the `types` (uniform type identifiers). Resolves with none when cancelled. */
  pickFiles(limit: number, types: readonly string[]): Promise<readonly PickedFile[]>;
}>("NyteQuickLook");
