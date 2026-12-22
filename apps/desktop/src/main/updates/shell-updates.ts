import type { ShellUpdates } from "../../shared/bridge-contract.ts";
import type { UpdateChannel, UpdateState } from "../../shared/update-state.ts";
import { shownStagedBuild } from "./staged-build.ts";
import type { StagedBuild } from "./staged-build.ts";

/**
 * What the update card in General shows: the feed's update state as the controller has it, and beside it,
 * never in it, a build `pnpm install:desktop` staged. A staged build has no archive for the
 * updater to install, so it must never read as `ready`.
 */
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

/**
 * Restart to Update: into the staged build when there is one, which quits and swaps the bundle
 * without the updater; otherwise into the feed's update once it is ready.
 */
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
