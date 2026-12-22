import type { ShellUpdates } from "../../shared/bridge-contract.ts";
import type { UpdateChannel, UpdateState } from "../../shared/update-state.ts";
import { shownStagedBuild } from "./staged-build.ts";
import type { StagedBuild } from "./staged-build.ts";

export function shellUpdates({
  version,
  channel,
  state,
  unavailable,
  checkedAt,
  staged,
}: {
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly state: UpdateState;
  readonly unavailable: string | undefined;
  readonly checkedAt: string | undefined;
  readonly staged: StagedBuild | undefined;
}): ShellUpdates {
  const shown = shownStagedBuild(staged);

  return {
    version,
    channel,
    state,
    ...(unavailable === undefined ? {} : { unavailable }),
    ...(checkedAt === undefined ? {} : { checkedAt }),
    ...(shown === undefined ? {} : { staged: shown }),
  };
}

export async function restartToUpdate({
  staged,
  installStaged,
  feedReady,
  restartIntoFeed,
}: {
  readonly staged: () => StagedBuild | undefined;
  readonly installStaged: (staged: StagedBuild) => void;
  readonly feedReady: () => boolean;
  readonly restartIntoFeed: () => Promise<void>;
}): Promise<"staged" | "feed" | "nothing"> {
  const build = staged();

  if (build !== undefined) {
    installStaged(build);

    return "staged";
  }
  if (!feedReady()) return "nothing";
  await restartIntoFeed();

  return "feed";
}
