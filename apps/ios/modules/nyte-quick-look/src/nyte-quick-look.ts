import { requireNativeModule } from "expo";

export interface PickedFile {
  readonly uri: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
}

export const quickLook = requireNativeModule<{
  createFile(name: string): string;
  appendFile(path: string, bytes: Uint8Array): Promise<void>;
  preview(path: string): Promise<void>;
  pickFiles(limit: number): Promise<readonly PickedFile[]>;
  removePickedFile(uri: string): void;
}>("NyteQuickLook");
