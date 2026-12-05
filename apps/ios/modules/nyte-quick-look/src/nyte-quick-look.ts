import { requireNativeModule } from "expo";

/** A file the Files picker copied into this app: its copy's URI, name, MIME type and byte count. */
export interface PickedFile {
  readonly uri: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
}

/** Quick Look for a file this app writes, and the Files picker. */
export const quickLook = requireNativeModule<{
  /** Makes an empty file named `name` to fill with `appendFile` and show with `preview`. It replaces the file made before it. */
  createFile(name: string): string;
  appendFile(path: string, bytes: Uint8Array): Promise<void>;
  /** Shows the file in Quick Look, which offers Share and Save to Files. Resolves when it closes, after deleting the file. */
  preview(path: string): Promise<void>;
  /**
   * Shows the Files picker for up to `limit` files of any type. Resolves with copies kept in this
   * app's Application Support folder, which outlive a relaunch, or none when cancelled.
   */
  pickFiles(limit: number): Promise<readonly PickedFile[]>;
  /** Reads a copy `pickFiles` made. */
  readPickedFile(uri: string): Promise<Uint8Array>;
  /** Deletes a copy `pickFiles` made. Does nothing for any other file. */
  removePickedFile(uri: string): void;
}>("NyteQuickLook");
