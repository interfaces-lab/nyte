import { EmptyState } from "../ui/empty-state.tsx";
import { Gutter } from "../ui/layout.tsx";
import { TranscriptSkeleton } from "../ui/skeleton.tsx";
import { ErrorBlock } from "./bubble.tsx";

/** A chat with neither the host's view nor a saved copy: loading, not saved here while the host is away, or failed. */
export function UnloadedChat({
  away,
  loadError,
}: {
  away: string | undefined;
  loadError: string | undefined;
}) {
  if (away !== undefined) {
    return (
      <EmptyState title="Not saved on this iPhone" description={away} systemImage="icloud.slash" />
    );
  }

  if (loadError === undefined) return <TranscriptSkeleton />;

  return (
    <Gutter end="answer">
      <ErrorBlock title="Couldn't load this chat." detail={loadError} />
    </Gutter>
  );
}
