import type { StoreFile } from "../server/client.ts";

/** A file the composer has put on the server's host; a send names `upload.path`. */
export type ComposerAttachment =
  | {
      readonly kind: "image";
      readonly id: string;
      readonly name: string;
      readonly previewUrl: string;
      readonly upload: StoreFile;
    }
  | {
      readonly kind: "file";
      readonly id: string;
      readonly name: string;
      readonly upload: StoreFile;
    };
