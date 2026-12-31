import type { Connection } from "@nyte-ai/sdk/connect";
import { useModelsFeed, useSettingsFeed, useWorkspacesFeed } from "@nyte-ai/sdk/react";
import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import type { Root } from "react-dom/client";
import { flushSync } from "react-dom";
import type { ShellBridge } from "../../shared/bridge-contract.ts";
import { readOpenSection } from "./sections.ts";
import { SettingsApp, settingsPage } from "./settings-app.tsx";

function WarmFeeds({ connection }: { readonly connection: Connection }): null {
  useSettingsFeed(connection);
  useModelsFeed(connection);
  useWorkspacesFeed(connection);

  return null;
}

/** Draws the Settings window's page anew on each open. */
export function runSettings(
  root: Pick<Root, "render">,
  connection: Connection,
  shell: Pick<ShellBridge, "onSettingsOpen" | "onSettingsClose" | "windowReady">,
): void {
  let open = false;

  const draw = (shown: boolean): void =>
    flushSync(() =>
      root.render(
        <StrictMode>
          <WarmFeeds connection={connection} />
          {shown && (
            <MotionConfig reducedMotion="user">
              <SettingsApp connection={connection} />
            </MotionConfig>
          )}
        </StrictMode>,
      ),
    );

  shell.onSettingsOpen((page) => {
    if (open) return;
    const asked = readOpenSection(page);

    if (asked !== undefined) settingsPage.set(asked);
    open = true;
    draw(false);
    draw(true);
    shell.windowReady();
  });
  shell.onSettingsClose(() => {
    open = false;
    draw(false);
  });

  draw(true);
  shell.windowReady();
}
