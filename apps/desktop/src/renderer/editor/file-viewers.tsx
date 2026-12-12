import { create, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { Button } from "@nyte-ai/ui/button";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { getShellBridge } from "../lib/shell-bridge.ts";

export const viewerStyles = create({
  root: {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  hidden: { visibility: "hidden", pointerEvents: "none" },
  message: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.s2,
    padding: space.s5,
    color: role.contentSecondary,
    textWrap: "pretty",
  },
  messageTitle: { color: role.contentPrimary, fontWeight: type.weightMedium },
  messageDetail: { overflowWrap: "anywhere" },
  status: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    flexShrink: 0,
    minHeight: control.heightMd,
    paddingInline: space.s2_5,
    color: role.contentSecondary,
    fontSize: type.fontXs,
    lineHeight: type.leadingSm,
  },
  statusText: { flex: 1, minWidth: 0 },
});

export function viewerRoot(active: boolean) {
  return {
    "aria-hidden": !active,
    inert: !active,
    ...props(viewerStyles.root, !active && viewerStyles.hidden),
  };
}

export function FileMessage(input: {
  readonly active: boolean;
  readonly alert?: boolean;
  readonly title: string;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <div {...viewerRoot(input.active)}>
      <div
        role={input.alert === true ? "alert" : "status"}
        {...props(text.sm, viewerStyles.message)}
      >
        <span {...props(viewerStyles.messageTitle)}>{input.title}</span>
        {input.children}
      </div>
    </div>
  );
}

function revealLabel(platform: string): string {
  if (platform === "darwin") return "Reveal in Finder";

  return platform === "win32" ? "Reveal in File Explorer" : "Open Containing Folder";
}

export function RevealButton(input: { readonly path: string }): ReactElement | null {
  const bridge = getShellBridge();

  if (bridge.platform === "web") return null;

  return (
    <Button onClick={() => void bridge.revealInFolder(input.path)}>
      {revealLabel(bridge.platform)}
    </Button>
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  return `${value < 10 ? value.toFixed(1) : String(Math.round(value))} ${units[unit] ?? "GB"}`;
}
