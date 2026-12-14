import { useState, useSyncExternalStore } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { Type } from "typebox";
import { persisted } from "../../lib/persisted.ts";
import { useTranscriptScope } from "../transcript-context.ts";

const SHOWN_LIVE = "live:";

type Scope = NonNullable<ReturnType<typeof useTranscriptScope>>;

const listeners = new Set<() => void>();

const stepsSchema = Type.Array(Type.Tuple([Type.String({ minLength: 1 }), Type.Boolean()]));

const stepGroups = new Map<string, ReturnType<typeof storedGroups>>();

function storedGroups(chat: string) {
  return persisted(`nyte.desktop.step-groups.v1:${chat}`, stepsSchema, []);
}

function chatGroups(scope: Scope): ReturnType<typeof storedGroups> {
  const kept = stepGroups.get(scope.chatId) ?? storedGroups(scope.chatId);
  stepGroups.set(scope.chatId, kept);

  return kept;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function readGroup(scope: Scope | undefined, key: string | undefined): boolean | undefined {
  return scope === undefined || key === undefined
    ? undefined
    : chatGroups(scope)
        .get()
        .find(([kept]) => kept === key)?.[1];
}

function writeGroup(scope: Scope, key: string, value: boolean): void {
  const groups = new Map(chatGroups(scope).get());
  groups.delete(key);
  groups.set(key, value);

  const kind = [...groups.keys()].filter(
    (kept) => kept.startsWith(SHOWN_LIVE) === key.startsWith(SHOWN_LIVE),
  );

  const oldest = kind.slice(0, Math.max(0, kind.length - 64));

  for (const stale of oldest) groups.delete(stale);
  chatGroups(scope).set([...groups]);

  for (const listener of listeners) listener();
}

export function useGroupOpen(
  key: string | undefined,
): readonly [boolean | undefined, (open: boolean) => void] {
  const scope = useTranscriptScope();
  const read = (): boolean | undefined => readGroup(scope, key);
  const stored = useSyncExternalStore(subscribe, read, read);
  const [local, setLocal] = useState<boolean | undefined>();

  if (scope === undefined || key === undefined) return [local, setLocal];

  return [stored, (next) => writeGroup(scope, key, next)];
}

export function useShownLive(thoughtKey: string | undefined, live: boolean): boolean {
  const scope = useTranscriptScope();
  const key = thoughtKey === undefined ? undefined : `${SHOWN_LIVE}${thoughtKey}`;
  const [shown] = useState(() => live || readGroup(scope, key) === true);

  useMountEffect(() => {
    if (live && scope !== undefined && key !== undefined) writeGroup(scope, key, true);
  });

  return shown;
}
