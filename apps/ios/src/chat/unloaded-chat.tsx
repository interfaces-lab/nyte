import { Inset } from "../ui/layout.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import { TranscriptSkeleton } from "./transcript-skeleton.tsx";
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
      <Unavailable title="Not saved on this iPhone" description={away} systemImage="icloud.slash" />
    );
  }

  if (loadError === undefined) return <TranscriptSkeleton />;

  return (
    <Inset>
      <ErrorBlock title="Couldn't load this chat." detail={loadError} />
    </Inset>
  );
}
