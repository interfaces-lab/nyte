import { requireNativeModule, requireNativeView } from "expo";
import type { NativeModule } from "expo";
import type { ViewProps } from "react-native";

/** An attachment a paste or a drop kept in this app: its copy's URI, name, MIME type and byte count. */
export interface ReceivedFile {
  readonly uri: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
}

/**
 * What a paste or a drop brought: the attachments kept, how many didn't fit in the room left
 * (`skipped`), and how many couldn't be loaded (`failed`).
 */
export interface Intake {
  readonly files: readonly ReceivedFile[];
  readonly skipped: number;
  readonly failed: number;
}

/** A video made ready to send, with a poster frame beside it when one could be drawn. */
export interface ExportedVideo extends ReceivedFile {
  readonly poster?: string;
  readonly seconds: number;
}

declare class NyteAttachModule extends NativeModule<{
  onVideoProgress(event: { job: string; progress: number }): void;
}> {
  holdsAttachments(): boolean;
  pasteAttachments(room: number): Promise<Intake>;
  exportVideo(job: string, uri: string, limit: number): Promise<ExportedVideo>;
  cancelVideoExport(job: string): void;
  keepFile(uri: string, name: string): ReceivedFile;
}

/**
 * The attachment module. `holdsAttachments` checks whether the pasteboard holds an image, a video
 * or a file by its types alone, so iOS doesn't ask. `pasteAttachments(room)` takes up to `room` of
 * them, and iOS may ask the person to allow pasting. `exportVideo` makes a Photos video (`ph://`
 * id) or a kept file at most `limit` bytes: as it is when it fits, else an MP4 at the best quality
 * that fits. It rejects with `ERR_VIDEO_TOO_LARGE` when nothing fits and `ERR_VIDEO_CANCELLED` once
 * `cancelVideoExport(job)` stops it. `keepFile` moves a `file://` URI into an attachment folder of
 * its own, named `name`, where it outlives a relaunch until `discardAttachment` removes it.
 */
export const nyteAttach = requireNativeModule<NyteAttachModule>("NyteAttach");

export type AttachDropZoneProps = ViewProps & {
  /** How many more attachments fit. */
  room: number;
  /** Whether the composer takes attachments now. */
  accepting: boolean;
  onDropHover?: (event: { nativeEvent: { active: boolean } }) => void;
  onReceiving?: (event: { nativeEvent: { count: number } }) => void;
  onReceive?: (event: { nativeEvent: Intake }) => void;
};

/** A view that takes attachments dropped on it, and the ones a field inside it pastes. */
export const AttachDropZoneView = requireNativeView<AttachDropZoneProps>("NyteAttach");
