import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { Type } from "typebox";
import { persisted, usePersisted } from "../lib/persisted.ts";
import { SettingsRow, SettingsSection, SwitchRow } from "./rows.tsx";

/** Developer Mode: shows the settings for working on Nyte itself, in Nyte and Nyte Code. */
export const developerMode = persisted(
  "nyte.desktop.code.developer-mode.v1",
  Type.Boolean(),
  false,
);

const styles = create({
  value: {
    marginInlineEnd: space.s3,
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
  },
});

/** What this window's connection to the server says, in a few words. */
export function connectionText(state: ConnectionState): string {
  switch (state.kind) {
    case "connecting":
      return "Connecting";
    case "open":
      return "Running";
    case "away":
      return `Away: ${state.reason}`;
    case "refused":
      return state.message;
    case "closed":
      return "Closed";
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
  }
}

function LocalApi({ connection }: { readonly connection: Connection }): ReactElement {
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);
  const server = useSnapshotFeed(
    "server.watch",
    (signal) => connection.watch("server.watch", {}, { signal }),
    [connection],
  );
  const home = server.status === "ready" ? server.data.home : undefined;

  return (
    <SettingsSection
      title="Local API"
      description="Where the server listens on this Mac, and whether it speaks this app's API."
    >
      <SettingsRow
        title="Socket"
        description={home === undefined ? "—" : `${home}/server/nyte.sock`}
        controlWidth="wide"
      >
        <span {...props(styles.value)}>
          {state.kind === "open"
            ? state.sameSchema
              ? "Same API as this app"
              : "Another version of the API"
            : connectionText(state)}
        </span>
      </SettingsRow>
    </SettingsSection>
  );
}

export function DeveloperSettings({
  connection,
}: {
  readonly connection: Connection;
}): ReactElement {
  const developer = usePersisted(developerMode);

  return (
    <>
      <SettingsSection>
        <SwitchRow
          setting={developerMode}
          title="Developer Mode"
          description="Show the local API and other settings for working on Nyte itself"
        />
      </SettingsSection>
      {developer && <LocalApi connection={connection} />}
    </>
  );
}
