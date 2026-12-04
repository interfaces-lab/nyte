import { useRef } from "react";
import { Keyboard } from "react-native";
import { router, useNavigation } from "expo-router";
import { useMMKVString } from "react-native-mmkv";
import { css, html } from "react-strict-dom";
import type { SessionId, WorkspaceInfo } from "@nyte-ai/sdk";
import { useQuery } from "@tanstack/react-query";
import { describeHostError } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { queuedStartCopy } from "../computers/host-status.ts";
import { workspacesRecord } from "../store/records.ts";
import { glyphs, layout, space, textStyles, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { Loader } from "../ui/loader.tsx";
import {
  FOLDER_KEY,
  parseWaitingStarts,
  selectedFolder,
  WAITING_STARTS_KEY,
} from "./workspace-start.ts";
import type { WaitingStart } from "./workspace-start.ts";

export type RegistryFolders =
  | { kind: "loading" }
  | { kind: "failed"; message: string; refresh: () => void }
  | {
      kind: "ready";
      all: readonly WorkspaceInfo[];
      ready: readonly WorkspaceInfo[];
      selected: WorkspaceInfo | undefined;
      choose: (id: string) => void;
      refresh: () => void;
    };

/** The host's folders: the saved ones at once, then the host's own once it answers, which are saved in turn. */
export function useRegistryFolders(): RegistryFolders {
  const { client, store, newerHost } = useHost();
  const [chosenId, setChosenId] = useMMKVString(FOLDER_KEY, store.data);
  const saved = workspacesRecord.read(store.records);

  const query = useQuery({
    queryKey: ["registered-workspaces"],
    queryFn: async (): Promise<readonly WorkspaceInfo[]> => {
      const rows = await client.workspaces.list();
      workspacesRecord.write(store.records, { savedAt: Date.now(), value: rows });

      return rows;
    },
    initialData: saved?.value,
    initialDataUpdatedAt: saved?.savedAt,
  });

  const rows = query.data;
  const refresh = () => void query.refetch();

  if (rows === undefined && query.isError) {
    return { kind: "failed", message: describeHostError(query.error, newerHost), refresh };
  }

  if (rows === undefined) return { kind: "loading" };

  return {
    kind: "ready",
    all: rows,
    ready: rows.filter((row) => row.availability.kind === "available"),
    selected: selectedFolder(rows, chosenId),
    choose: setChosenId,
    refresh,
  };
}

/** The new chats waiting in the send journal for the active host. */
export function useWaitingStarts(): readonly WaitingStart[] {
  const store = useHost().store;
  const text = useMMKVString(WAITING_STARTS_KEY, store.data)[0];

  return parseWaitingStarts(text);
}

/** Opens a chat the host just started, while New Agent is still on screen. */
export function useOpenStartedChat(): (session: SessionId) => void {
  const navigation = useNavigation();
  const mounted = useRef(true);

  useMountEffect(() => () => {
    mounted.current = false;
  });

  return (session) => {
    if (!mounted.current || !navigation.isFocused()) return;
    Keyboard.dismiss();
    router.replace(`/chat/${session}`);
  };
}

/** The new chats waiting for the host, each with what it is waiting on. */
export function WaitingStartStrip({ starts }: { starts: readonly WaitingStart[] }) {
  const theme = useTheme();
  const host = useHost().host;
  const status = useHostStatus().status;
  const connected = status.kind === "live" || status.kind === "syncing";

  return (
    <html.div style={styles.strip}>
      {starts.map((start) => (
        <html.div key={start.session} style={styles.start}>
          <html.p style={[textStyles.meta, styles.line]}>{`\u201C${start.preview}\u201D`}</html.p>
          <html.div style={styles.status} role="status">
            {connected ? <Loader size={glyphs.status} color={theme.secondaryLabel} /> : null}
            <html.span style={textStyles.meta}>
              {connected ? "Starting chat\u2026" : queuedStartCopy(host.name)}
            </html.span>
          </html.div>
        </html.div>
      ))}
    </html.div>
  );
}

const styles = css.create({
  strip: { display: "flex", flexDirection: "column", gap: space.control },
  start: { display: "flex", flexDirection: "column", gap: space.hairline },
  line: { margin: 0, textAlign: "start" },
  status: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.glyphLabelGap,
  },
});
