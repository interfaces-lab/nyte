import { useState, useSyncExternalStore } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useTranscriptScope } from "./transcript-context.tsx";

const SHOWN_LIVE = "live:";

const listeners = new Set<() => void>();
const groupsByChat = new Map<string, Map<string, boolean>>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function readGroup(chatId: string | undefined, key: string | undefined): boolean | undefined {
  return chatId === undefined || key === undefined ? undefined : groupsByChat.get(chatId)?.get(key);
}

function writeGroup(chatId: string, key: string, value: boolean): void {
  const existing = groupsByChat.get(chatId) ?? new Map<string, boolean>();
  const groups = new Map(existing);
  groups.delete(key);
  groups.set(key, value);

  const kind = [...groups.keys()].filter(
    (kept) => kept.startsWith(SHOWN_LIVE) === key.startsWith(SHOWN_LIVE),
  );

  const oldest = kind.slice(0, Math.max(0, kind.length - 64));

  for (const stale of oldest) groups.delete(stale);

  groupsByChat.set(chatId, groups);

  for (const listener of listeners) listener();
}

export function clearStepGroupOpen(chatId?: string): void {
  if (chatId === undefined) groupsByChat.clear();
  else groupsByChat.delete(chatId);
  for (const listener of listeners) listener();
}

export function useStepGroupOpen(
  key: string | undefined,
): readonly [boolean | undefined, (open: boolean) => void] {
  const chatId = useTranscriptScope()?.chatId;
  const stored = useSyncExternalStore(
    subscribe,
    () => readGroup(chatId, key),
    () => readGroup(chatId, key),
  );
  const [local, setLocal] = useState<boolean | undefined>();

  if (chatId === undefined || key === undefined) return [local, setLocal];

  return [stored, (next) => writeGroup(chatId, key, next)];
}

export function useShownLive(thoughtKey: string | undefined, live: boolean): boolean {
  const chatId = useTranscriptScope()?.chatId;
  const key = thoughtKey === undefined ? undefined : `${SHOWN_LIVE}${thoughtKey}`;
  const [shown] = useState(() => live || readGroup(chatId, key) === true);

  useMountEffect(() => {
    if (live && chatId !== undefined && key !== undefined) writeGroup(chatId, key, true);
  });

  return shown;
}
