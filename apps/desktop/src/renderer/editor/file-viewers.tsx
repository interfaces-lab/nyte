import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Button } from "@nyte-ai/ui/button";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { getShellBridge } from "../lib/shell-bridge.ts";
import type { MediaFile } from "./file-reads.ts";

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
  image: {
    display: "grid",
    placeItems: "center",
    flex: 1,
    minHeight: 0,
    overflow: "auto",
    padding: space.s5,
  },
  picture: { display: "block", maxWidth: "100%", maxHeight: "100%", objectFit: "contain" },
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

function MediaFrame(input: {
  readonly active: boolean;
  readonly details: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div {...viewerRoot(input.active)}>
      <div {...props(viewerStyles.image)}>{input.children}</div>
      <div {...props(viewerStyles.status)}>
        <span {...props(truncate, viewerStyles.statusText)}>{input.details}</span>
      </div>
    </div>
  );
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

export function FileImage(input: {
  readonly active: boolean;
  readonly document: MediaFile;
  readonly url: string;
}): ReactElement {
  const path = input.document.path;
  const [attempt, setAttempt] = useState(0);
  const [broken, setBroken] = useState(false);

  if (broken) {
    return (
      <FileMessage active={input.active} alert title="The image could not be loaded.">
        <Button
          onClick={() => {
            setBroken(false);
            setAttempt((current) => current + 1);
          }}
        >
          Retry
        </Button>
      </FileMessage>
    );
  }

  return (
    <MediaFrame active={input.active} details={mediaDetails(input.document)}>
      <img
        src={attempt === 0 ? input.url : `${input.url}&attempt=${String(attempt)}`}
        alt={path.split("/").at(-1)}
        onError={() => setBroken(true)}
        {...props(viewerStyles.picture)}
      />
    </MediaFrame>
  );
}

export function FileVideo(input: {
  readonly active: boolean;
  readonly document: MediaFile;
  readonly url: string;
}): ReactElement {
  const path = input.document.path;
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<"unsupported" | "stopped">();
  const progress = useRef({ renewed: false, at: 0 });
  const details = mediaDetails(input.document);
  const url = attempt === 0 ? input.url : `${input.url}&attempt=${String(attempt)}`;

  const renew = (at: number): void => {
    progress.current = { renewed: true, at };
    setFailure(undefined);
    setAttempt((current) => current + 1);
  };

  if (failure === "unsupported") {
    return (
      <FileMessage active={input.active} title="This video can't be played here.">
        <span>{details}</span>
        <RevealButton path={path} />
      </FileMessage>
    );
  }

  if (failure === "stopped") {
    return (
      <FileMessage active={input.active} alert title="The video could not be loaded.">
        <Button onClick={() => renew(progress.current.at)}>Retry</Button>
      </FileMessage>
    );
  }

  return (
    <MediaFrame active={input.active} details={details}>
      <video
        ref={(video) => {
          if (!input.active) video?.pause();
        }}
        src={url}
        controls
        preload="metadata"
        aria-label={path.split("/").at(-1)}
        onLoadedMetadata={(event) => {
          event.currentTarget.currentTime = progress.current.at;
          progress.current = { renewed: false, at: progress.current.at };
        }}
        onError={(event) => {
          const video = event.currentTarget;
          const at = video.currentTime > 0 ? video.currentTime : progress.current.at;

          if (!progress.current.renewed) {
            renew(at);

            return;
          }

          progress.current = { renewed: true, at };
          setFailure(
            video.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
              ? "unsupported"
              : "stopped",
          );
        }}
        {...props(viewerStyles.picture)}
      />
    </MediaFrame>
  );
}

function mediaDetails(document: MediaFile): string {
  return `${document.mime} · ${formatBytes(document.size)}`;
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
