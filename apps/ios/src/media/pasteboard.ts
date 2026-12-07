import { nyteAttach } from "../../modules/nyte-attach/src/nyte-attach.ts";
import type { Intake, ReceivedFile } from "../../modules/nyte-attach/src/nyte-attach.ts";

export type { Intake, ReceivedFile };

/**
 * Whether the pasteboard holds an image, a video or a file to attach. It checks only the types,
 * so iOS doesn't ask the person to allow pasting.
 */
export function pasteboardHoldsAttachments(): boolean {
  return nyteAttach.holdsAttachments();
}

/**
 * Copies up to `room` attachments from the pasteboard into this app. iOS asks the person to allow
 * pasting the first time, so call it only once they chose Paste.
 */
export function readPastedAttachments(room: number): Promise<Intake> {
  return nyteAttach.pasteAttachments(room);
}
