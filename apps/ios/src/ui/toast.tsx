import { useSyncExternalStore } from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Glyph } from "./glyph.tsx";
import { KeyboardDock } from "./keyboard.tsx";
import { NoticeCard } from "./notice-card.tsx";
import { sizes, space } from "./theme.ts";

interface Toast {
  id: number;
  title: string;
  body?: string;
}

const VISIBLE_LIMIT = 3;

const SHOWN_MS = 4000;

const STACK_GAP = 10;

const TRAY_AND_COMPOSER_CLEARANCE = sizes.target + space.control + sizes.target + space.control * 3;
const TRAY_OFFSET = sizes.target + space.control;

let toasts: Toast[] = [];

let lastId = 0;

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function remove(id: number) {
  toasts = toasts.filter((shown) => shown.id !== id);
  emit();
}

function showError(title: string, body?: string) {
  lastId += 1;
  toasts = [{ id: lastId, title, body }, ...toasts].slice(0, VISIBLE_LIMIT);
  AccessibilityInfo.announceForAccessibility(body === undefined ? title : `${title}. ${body}`);
  emit();
}

/** Shows a failure the person should know about but can't act on here, above the composer. */
export const toast = { error: showError };

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** Draws the toasts. Mount it once, above the navigation stack, riding above tray, composer, and keyboard. */
export function Toaster() {
  const insets = useSafeAreaInsets();
  const shown = useSyncExternalStore(subscribe, () => toasts);

  if (shown.length === 0) return null;

  return (
    <KeyboardDock
      bottomInset={insets.bottom + TRAY_OFFSET}
      style={[
        stack.host,
        {
          bottom: insets.bottom + TRAY_AND_COMPOSER_CLEARANCE,
          left: space.gutter + insets.left,
          right: space.gutter + insets.right,
        },
      ]}
    >
      {shown.map((item) => (
        <NoticeCard
          key={item.id}
          edge="bottom"
          leading={<Glyph name="exclamationmark.circle.fill" tone="errorInk" />}
          title={item.title}
          body={item.body}
          shownFor={SHOWN_MS}
          onDismissed={() => remove(item.id)}
        />
      ))}
    </KeyboardDock>
  );
}

const stack = StyleSheet.create({
  host: {
    position: "absolute",
    gap: STACK_GAP,
    flexDirection: "column",
    zIndex: 10,
  },
});
