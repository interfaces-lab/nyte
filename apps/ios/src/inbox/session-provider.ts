import type { SessionInfo } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { mainHead } from "@nyte-ai/plugin/client/presentation";
import { cachedChatView } from "../computers/live.ts";
import type { HostStore } from "../store/host-store.ts";
import { decodeTranscript, transcriptKey } from "../store/transcripts.ts";
import type { Provider } from "../ui/provider-logos.ts";

const PROVIDER_MARKS: ReadonlyMap<string, Provider> = new Map([
  ["anthropic", "claude"],
  ["claude-agent", "claude"],
  ["claude-code", "claude"],
  ["openai", "openai"],
  ["openai-codex", "openai"],
  ["google", "gemini"],
  ["gemini", "gemini"],
]);

/** The configured provider's mark from an already known or saved chat head. */
export function sessionProvider({
  session,
  client,
  store,
}: {
  session: SessionInfo;
  client: HostClient;
  store: HostStore;
}): Provider | undefined {
  const head = mainHead(session);

  if (head === undefined) return undefined;
  const view =
    cachedChatView(client, session.id, head.name) ??
    decodeTranscript(store.data.getString(transcriptKey(session.id, head.name)))?.value;
  const configuration = view?.configuration.selected ?? view?.configuration.effective;
  const provider = configuration?.model.provider;

  return provider === undefined ? undefined : PROVIDER_MARKS.get(provider.trim().toLowerCase());
}
