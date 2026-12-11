import { intent } from "@nyte-ai/ui/surface-theme";
import { Dialog } from "@nyte-ai/ui/dialog";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import { Button } from "@nyte-ai/ui/button";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { appearance, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { getShellBridge } from "../lib/shell-bridge.ts";

export interface AppInfo {
  readonly name: string;
  readonly version: string;
  readonly os: string;
  readonly arch: string;
  readonly electron: string;
  readonly chrome: string;
}

const styles = create({
  popup: {
    alignItems: "center",
    gap: 0,
    width: "min(440px, calc(100vw - 48px))",
    padding: space.s8,
    textAlign: "center",
  },
  close: {
    position: "absolute",
    top: 10,
    insetInlineEnd: 10,
    display: "grid",
    placeItems: "center",
    width: 40,
    height: 40,
    padding: 0,
    borderStyle: "none",
    borderRadius: "50%",
    color: {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
    },
    backgroundColor: {
      default: "transparent",
      ":hover": { [media.hover]: role.fillTertiary },
    },
    cursor: appearance.cursorInteractive,
  },
  icon: {
    width: 112,
    height: 112,
    marginBottom: space.s3,
    flexShrink: 0,
  },
  iconFallback: {
    display: "grid",
    placeItems: "center",
    color: role.contentPrimary,
  },
  title: {
    margin: 0,
    fontSize: type.font3xl,
    fontWeight: type.weightSemibold,
    lineHeight: type.leading3xl,
    letterSpacing: "-0.8px",
    textWrap: "balance",
  },
  version: {
    margin: `${space.s2} 0 0`,
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
  },
  credit: {
    margin: `${space.s5} 0 ${space.s6}`,
    color: role.contentSecondary,
  },
  error: {
    margin: `${space.s3} 0 0`,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
});

export function formatAboutVersionInfo(info: AppInfo): string {
  return [
    `${info.name} ${info.version}`,
    `${info.os} (${info.arch})`,
    `Electron ${info.electron}`,
    `Chromium ${info.chrome}`,
  ].join("\n");
}

export function AboutDialog({
  info,
  icon,
  onClose,
}: {
  readonly info: AppInfo;
  readonly icon?: string;
  readonly onClose: () => void;
}): ReactElement {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Popup xstyle={styles.popup}>
        <Dialog.Close aria-label="Close About" xstyle={[styles.close, focus.ring]}>
          <Icon name="x" size="lg" />
        </Dialog.Close>
        {icon !== undefined && icon !== "" ? (
          <img src={icon} alt="" width={112} height={112} {...props(styles.icon)} />
        ) : (
          <span aria-hidden {...props(styles.icon, styles.iconFallback)}>
            <Icon name="moon" size="lg" />
          </span>
        )}
        <Dialog.Title xstyle={styles.title}>{info.name}</Dialog.Title>
        <Dialog.Description xstyle={[text.lg, styles.version]}>
          Version {info.version}
        </Dialog.Description>
        <p {...props(text.base, styles.credit)}>Made by Interfaces</p>
        <Button
          variant="outline"
          onClick={() => {
            void getShellBridge()
              .writeClipboardText(formatAboutVersionInfo(info))
              .then(
                () => setCopyStatus("copied"),
                () => setCopyStatus("failed"),
              );
          }}
        >
          <span aria-live="polite">
            {copyStatus === "copied" ? "Copied" : "Copy version info"}
          </span>
        </Button>
        {copyStatus === "failed" && (
          <p role="alert" {...props(intent.danger, styles.error)}>
            Couldn't copy version info. Try again.
          </p>
        )}
      </Dialog.Popup>
    </Dialog.Root>
  );
}
