import { router } from "expo-router";
import { Screen } from "./layout.tsx";
import { Unavailable } from "./unavailable.tsx";

export function NotFound({ title, description }: { title: string; description: string }) {
  return (
    <Screen centered readingColumn>
      <Unavailable
        title={title}
        description={description}
        systemImage="questionmark.circle"
        actions={[{ label: "Back to Inbox", prominent: true, onPress: () => router.navigate("/") }]}
      />
    </Screen>
  );
}
