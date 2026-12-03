import { useLocalSearchParams } from "expo-router";
import { css, html } from "react-strict-dom";
import { ReviewScreen } from "../../changes/review-screen.tsx";
import { EmptyState } from "../../ui/empty-state.tsx";
import { parseSessionId } from "../../chat/view-helpers.ts";

export default function Review() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const rawId = Array.isArray(id) ? id[0] : id;
  const parsed = parseSessionId(rawId);

  if (parsed === undefined) {
    return (
      <html.div style={styles.screen}>
        <EmptyState title="Chat not found" description="This chat doesn’t exist." />
      </html.div>
    );
  }

  return <ReviewScreen sessionId={parsed} />;
}

const styles = css.create({
  screen: { display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" },
});
