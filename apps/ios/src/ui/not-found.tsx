import { router } from "expo-router";
import { css, html } from "react-strict-dom";
import { Unavailable } from "./unavailable.tsx";

/** A route's answer to a link it can't open, centred on the screen with a way back to the Inbox. */
export function NotFound({ title, description }: { title: string; description: string }) {
  return (
    <html.div style={styles.screen}>
      <Unavailable
        title={title}
        description={description}
        systemImage="questionmark.circle"
        actions={[{ label: "Back to Inbox", onPress: () => router.navigate("/") }]}
      />
    </html.div>
  );
}

const styles = css.create({
  screen: { display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" },
});
