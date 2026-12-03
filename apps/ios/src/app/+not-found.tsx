import { css, html } from "react-strict-dom";
import { EmptyState } from "../ui/empty-state.tsx";
import { GlassButton } from "../ui/glass-button.tsx";

export default function NotFound() {
  return (
    <html.div style={styles.screen}>
      <EmptyState
        title="Page not found"
        description="This page doesn’t exist in Nyte."
        systemImage="magnifyingglass"
      >
        <GlassButton label="Back to Inbox" href="/" />
      </EmptyState>
    </html.div>
  );
}

const styles = css.create({
  screen: { display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" },
});
