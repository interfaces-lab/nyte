import { requireNativeModule, requireNativeView } from "expo";
import type { NativeModule } from "expo";
import type { ViewProps } from "react-native";

export interface ReceivedFile {
  readonly uri: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
}

export interface Intake {
  readonly files: readonly ReceivedFile[];
  readonly skipped: number;
  readonly failed: number;
}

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
  prepareImage(uri: string, maxPixels: number, quality: number): Promise<string | null>;
  keepFile(uri: string, name: string): ReceivedFile;
}

export const nyteAttach = requireNativeModule<NyteAttachModule>("NyteAttach");

export type AttachDropZoneProps = ViewProps & {
  room: number;
  accepting: boolean;
  onDropHover?: (event: { nativeEvent: { active: boolean } }) => void;
  onReceiving?: (event: { nativeEvent: { count: number } }) => void;
  onReceive?: (event: { nativeEvent: Intake }) => void;
};

export const AttachDropZoneView = requireNativeView<AttachDropZoneProps>("NyteAttach");
