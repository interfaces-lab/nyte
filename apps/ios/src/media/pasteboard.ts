import { nyteAttach } from "../../modules/nyte-attach/src/nyte-attach.ts";
import type { Intake } from "../../modules/nyte-attach/src/nyte-attach.ts";

export type { Intake };

export function pasteboardHoldsAttachments(): boolean {
  return nyteAttach.holdsAttachments();
}

export function readPastedAttachments(room: number): Promise<Intake> {
  return nyteAttach.pasteAttachments(room);
}
