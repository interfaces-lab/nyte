import { useLocalSearchParams } from "expo-router";
import { css, html } from "react-strict-dom";
import { ChangesScreen } from "../../changes/changes-screen.tsx";
import { EmptyState } from "../../ui/empty-state.tsx";
import { parseSessionId } from "../../chat/view-helpers.ts";
import { useHost } from "../../computers/host-context.tsx";

export default function Changes() {
  const { client } = useHost();

  const { id, path, source } = useLocalSearchParams<{
    id: string;
    path?: string;
    source?: string;
  }>();

  const rawId = Array.isArray(id) ? id[0] : id;
  const rawPath = Array.isArray(path) ? path[0] : path;
  const rawSource = Array.isArray(source) ? source[0] : source;
  const parsed = parseSessionId(rawId);

  if (parsed === undefined) {
    return (
      <html.div style={styles.screen}>
        <EmptyState title="Chat not found" description="This chat doesn’t exist." />
      </html.div>
    );
  }

  return (
    <ChangesScreen
      client={client}
      sessionId={parsed}
      initialPath={rawPath === "" ? undefined : rawPath}
      initialSource={rawSource === "mac" ? "mac" : undefined}
    />
  );
}

const styles = css.create({
  screen: { display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" },
});
