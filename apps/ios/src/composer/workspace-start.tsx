import { useRef, useState, useSyncExternalStore } from "react";
import { Alert, Keyboard } from "react-native";
import { router, useNavigation } from "expo-router";
import { createMMKV, useMMKVString } from "react-native-mmkv";
import { css, html } from "react-strict-dom";
import type { WorkspaceInfo } from "@nyte-ai/sdk";
import { useQuery } from "@tanstack/react-query";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { glyphs, layout, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { Button } from "../ui/button.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import {
  askStart,
  canEdit,
  canRetry,
  readAsking,
  parsePendingStart,
  refusalMessage,
  removeStart,
  selectedFolder,
  selectionKey,
  startKey,
  startPreview,
  subscribeAsking,
} from "./workspace-start.ts";
import type { PendingStart, StartInput } from "./workspace-start.ts";
import { Loader } from "../ui/loader.tsx";

export const workspaceStorage = createMMKV({ id: "nyte.workspaces" });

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

export function useRegistryFolders(): RegistryFolders {
  const { client, scope, newerHost } = useHost();
  const [chosenId, setChosenId] = useMMKVString(selectionKey(scope), workspaceStorage);

  const query = useQuery({
    queryKey: ["registered-workspaces"],
    queryFn: () => client.workspaces.list(),
  });

  if (query.isPending) return { kind: "loading" };

  if (query.isError) {
    return {
      kind: "failed",
      message: describeHostError(query.error, newerHost),
      refresh: () => void query.refetch(),
    };
  }

  return {
    kind: "ready",
    all: query.data,
    ready: query.data.filter((row) => row.availability.kind === "available"),
    selected: selectedFolder(query.data, chosenId),
    choose: setChosenId,
    refresh: () => void query.refetch(),
  };
}

export function usePendingStart(): PendingStart | undefined {
  const { scope } = useHost();
  const [text] = useMMKVString(startKey(scope), workspaceStorage);

  return parsePendingStart(text);
}

const replayed = new Set<string>();

export function useStartSender() {
  const { client, scope, newerHost } = useHost();
  const navigation = useNavigation();
  const mounted = useRef(true);

  useMountEffect(() => () => {
    mounted.current = false;
  });

  const open = (requestId: string, sessionId: string) => {
    Keyboard.dismiss();
    removeStart(workspaceStorage, scope, requestId);
    router.replace(`/chat/${sessionId}`);
  };

  const send = async (input: StartInput, waiting: boolean): Promise<string | undefined> => {
    replayed.add(JSON.stringify([scope, input.requestId]));
    const outcome = await askStart({ client, storage: workspaceStorage, scope, input });

    if (!mounted.current || !navigation.isFocused()) return undefined;

    switch (outcome.kind) {
      case "accepted":
        if (waiting) open(input.requestId, outcome.sessionId);

        return undefined;
      case "refused":
      case "asking":
        return undefined;
      case "unanswered":
        return describeHostError(outcome.cause, newerHost);
      default: {
        const exhaustive: never = outcome;

        return exhaustive;
      }
    }
  };

  return { send, open, scope };
}

export function PendingStartStrip({
  pending,
  onEdit,
}: {
  pending: PendingStart;
  onEdit: (pending: PendingStart) => void;
}) {
  const theme = useTheme();
  const { send, open, scope } = useStartSender();
  const [error, setError] = useState<string>();
  const { requestId } = pending.input;
  const receipt = pending.receipt;
  const asking = useSyncExternalStore(subscribeAsking, () => readAsking(scope, requestId));

  const retry = (waiting: boolean) => {
    setError(undefined);
    void send(pending.input, waiting).then(setError);
  };

  useMountEffect(() => {
    if (receipt === undefined && !replayed.has(JSON.stringify([scope, requestId]))) retry(false);
  });

  const edit = () => {
    if (receipt !== undefined) {
      onEdit(pending);

      return;
    }

    Alert.alert("Edit message?", "The host may have started this chat already.", [
      { text: "Cancel", style: "cancel" },
      { text: "Edit", onPress: () => onEdit(pending) },
    ]);
  };

  return (
    <html.div style={styles.strip} aria-busy={asking}>
      <html.p style={[textStyles.meta, styles.line]}>{`“${startPreview(pending.input)}”`}</html.p>
      {asking ? (
        <html.div style={styles.status} role="status">
          <Loader size={glyphs.status} color={theme.secondaryLabel} />
          <html.span style={textStyles.meta}>Starting chat…</html.span>
        </html.div>
      ) : (
        <>
          {receipt === undefined ? (
            <html.p role="status" style={[textStyles.meta, styles.line]}>
              {error ?? "The host hasn't confirmed this message."}
            </html.p>
          ) : receipt.kind === "accepted" ? (
            <html.p role="status" style={[textStyles.meta, styles.line]}>
              Chat started.
            </html.p>
          ) : (
            <html.p role="alert" style={[textStyles.meta, textTones.error, styles.line]}>
              {refusalMessage(receipt)}
            </html.p>
          )}
          <html.div style={styles.actions}>
            {receipt?.kind === "accepted" ? (
              <Button
                label="Open"
                size="compact"
                onPress={() => open(requestId, receipt.sessionId)}
              />
            ) : null}
            {canRetry(pending) ? (
              <Button
                label="Retry"
                size="compact"
                variant="secondary"
                onPress={() => retry(true)}
              />
            ) : null}
            {canEdit(pending) ? (
              <Button label="Edit" size="compact" variant="secondary" onPress={edit} />
            ) : null}
          </html.div>
        </>
      )}
    </html.div>
  );
}

const styles = css.create({
  strip: { display: "flex", flexDirection: "column", gap: space.hairline },
  line: { margin: 0, textAlign: "start" },
  status: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.glyphLabelGap,
  },
  actions: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.controlGap,
    paddingTop: space.hairline,
  },
});
