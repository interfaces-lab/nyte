import type { Dispatch, SetStateAction } from "react";
import { useMMKVString } from "react-native-mmkv";
import type { SessionId } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { draftKey } from "../answers/send-answer.ts";

/** The composer's text for a chat, or for New Agent without one, kept in the active host's store. */
export function useChatDraft(sessionId?: SessionId): [string, Dispatch<SetStateAction<string>>] {
  const store = useHost().store;
  const [draft, save] = useMMKVString(draftKey(sessionId), store.data);

  const setDraft: Dispatch<SetStateAction<string>> = (next) => {
    save((previous) => {
      const value = typeof next === "function" ? next(previous ?? "") : next;

      return value === "" ? undefined : value;
    });
  };

  return [draft ?? "", setDraft];
}
