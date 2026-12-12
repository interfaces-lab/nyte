import { useSyncExternalStore } from "react";
import type { RunState } from "../ui/run-state.ts";

interface ChatNotification {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly status: RunState;
}

const PREVIEW_SEQUENCE: readonly Omit<ChatNotification, "id">[] = [
  {
    title: "Go server gaps vs 0.3.3 TUI",
    body: "Working \u00B7 Running tests on nyte-mac",
    status: "working",
  },
  {
    title: "Composer alignment & offline flow",
    body: "Needs you \u00B7 Waiting for approval",
    status: "needsYou",
  },
  {
    title: "Glass component polish",
    body: "Finished \u00B7 Ready to review",
    status: "finished",
  },
];

interface NotificationPreviewState {
  readonly notification: ChatNotification | undefined;
  readonly toastVisible: boolean;
}

let state: NotificationPreviewState = {
  notification: undefined,
  toastVisible: false,
};

let stepIndex = -1;
let sequence = 0;

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/**
 * Cycles through preview chat notifications (`working` -> `needsYou` -> `finished` -> off)
 * so the tab icon notification surface and toast preview can be tested directly on device.
 */
export function cycleChatNotification() {
  stepIndex = (stepIndex + 1) % (PREVIEW_SEQUENCE.length + 1);

  if (stepIndex === PREVIEW_SEQUENCE.length) {
    state = { notification: undefined, toastVisible: false };
    emit();

    return;
  }

  const template = PREVIEW_SEQUENCE[stepIndex];

  if (template === undefined) return;
  sequence += 1;
  state = {
    notification: { ...template, id: `preview-${String(sequence)}` },
    toastVisible: true,
  };
  emit();
}

/** Hides the toast preview while keeping the tab icon notification dot active until cleared. */
export function dismissChatNotificationToast() {
  if (!state.toastVisible) return;
  state = { ...state, toastVisible: false };
  emit();
}

/** Clears both the preview toast and the preview badge on the Chats tab icon. */
export function clearChatNotificationPreview() {
  if (state.notification === undefined && !state.toastVisible) return;
  stepIndex = -1;
  state = { notification: undefined, toastVisible: false };
  emit();
}

export function useChatNotificationPreview(): NotificationPreviewState {
  return useSyncExternalStore(subscribe, () => state);
}
