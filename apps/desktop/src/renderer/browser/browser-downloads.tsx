import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { BrowserDownload } from "../../shared/browser-contract.ts";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { glyph, space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { formatBytes } from "../lib/format-bytes.ts";
import { getShellBridge, revealLabel } from "../lib/shell-bridge.ts";
import { browserBridge } from "./browser-bridge.ts";
import { dismissDownload } from "./browser-surfaces.ts";

const styles = create({
  list: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: role.strokeQuaternary,
  },
  item: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    paddingBlock: space.s1,
    paddingInline: space.s2_5,
    color: role.contentPrimary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  glyph: { display: "inline-flex", flexShrink: 0, width: glyph.sm, justifyContent: "center" },
  name: { flex: 1, minWidth: 0 },
  detail: {
    flexShrink: 0,
    color: role.contentTertiary,
    fontVariantNumeric: "tabular-nums",
  },
  failed: { color: role.contentTertiary },
});

function detail(download: BrowserDownload): string {
  switch (download.state) {
    case "progressing":
      return download.total > 0
        ? `${formatBytes(download.received)} of ${formatBytes(download.total)}`
        : formatBytes(download.received);
    case "completed":
      return formatBytes(download.received);
    case "cancelled":
      return "Cancelled";
    case "interrupted":
      return "Failed";
    case "blocked":
      return "Blocked";
    default: {
      const _exhaustive: never = download.state;

      return _exhaustive;
    }
  }
}

interface DownloadsBarProps {
  readonly surface: string;
  readonly downloads: readonly BrowserDownload[];
}

export function DownloadsBar({ surface, downloads }: DownloadsBarProps): ReactElement | null {
  if (downloads.length === 0) return null;
  const shell = getShellBridge();

  return (
    <div role="status" aria-label="Downloads" {...props(styles.list)}>
      {downloads.map((download) => {
        const running = download.state === "progressing";
        const done = download.state === "completed";

        return (
          <div key={download.id} {...props(styles.item, !running && !done && styles.failed)}>
            <span {...props(styles.glyph)}>
              {running ? <Loader /> : <Icon name={done ? "checkmark" : "x"} size="xs" />}
            </span>
            <span {...props(truncate, styles.name)} title={download.path || download.url}>
              {download.filename}
            </span>
            <span {...props(styles.detail)}>{detail(download)}</span>
            {download.state === "blocked" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  dismissDownload(surface, download.id);
                  void browserBridge()
                    ?.download({ surface, url: download.url })
                    .catch(() => undefined);
                }}
              >
                Download
              </Button>
            )}
            {running && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void browserBridge()
                    ?.cancelDownload({ surface, id: download.id })
                    .catch(() => undefined);
                }}
              >
                Cancel
              </Button>
            )}
            {done && (
              <Button
                iconOnly
                icon="folder-open"
                size="sm"
                aria-label={revealLabel(shell.platform)}
                onClick={() => void shell.revealInFolder(download.path).catch(() => undefined)}
              />
            )}
            {!running && (
              <Button
                iconOnly
                icon="x"
                size="sm"
                aria-label={`Dismiss ${download.filename}`}
                onClick={() => dismissDownload(surface, download.id)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
