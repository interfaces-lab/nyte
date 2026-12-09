import { router } from "expo-router";
import { Screen } from "./layout.tsx";
import { Unavailable } from "./unavailable.tsx";

/** A route's answer to a link it can't open, centred on the screen with a way back to the Inbox. */
export function NotFound({ title, description }: { title: string; description: string }) {
  return (
    <Screen centered readingColumn>
      <Unavailable
        title={title}
        description={description}
        systemImage="questionmark.circle"
        actions={[{ label: "Back to Inbox", onPress: () => router.navigate("/") }]}
      />
    </Screen>
  );
}
