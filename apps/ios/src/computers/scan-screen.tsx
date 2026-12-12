import { useRef, useState } from "react";
import { Linking, StatusBar, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isScannedCode, useCameraDevice, useCameraPermission } from "react-native-vision-camera";
import type { ScannedObject } from "react-native-vision-camera";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { closeSheet } from "../ui/form-sheet.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, sizes, space, textStyles, textTones, tokens, useTheme } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { CAMERA_OFF, INVALID_CODE, NO_CAMERA, SCAN_HINT } from "./connect-copy.ts";
import { pairingParams, parsePairingLink } from "./connection.ts";
import { CameraFeed } from "./scan-camera.tsx";

type ScanPhase = "looking" | "invalid" | "connecting";

/**
 * The pairing-code scanner, full screen over the camera in the dark scheme. A code that holds a
 * pairing link opens pairing with its server, which shows the code to confirm on the Mac.
 */
export function ScanScreen() {
  const insets = useSafeAreaInsets();
  const device = useCameraDevice("back");
  const permission = useCameraPermission();
  const [phase, setPhase] = useState<ScanPhase>("looking");
  const opened = useRef(false);
  const cameraReady = device !== undefined && permission.hasPermission;

  useMountEffect(() => {
    if (!permission.hasPermission && permission.canRequestPermission) {
      void permission.requestPermission();
    }
  });

  function readCodes(objects: ScannedObject[]) {
    const code = objects.find(isScannedCode)?.value;

    if (opened.current || code === undefined) return;

    try {
      const link = parsePairingLink(code);
      opened.current = true;
      setPhase("connecting");
      router.replace({ pathname: "/pair", params: pairingParams(link) });
    } catch {
      setPhase("invalid");
    }
  }

  function allowCamera() {
    if (permission.canRequestPermission) {
      void permission.requestPermission();

      return;
    }

    void Linking.openSettings().catch(() => toast.error("Couldn’t open Settings."));
  }

  const pasteLink = () => router.replace("/connect");

  return (
    <View style={fill}>
      <StatusBar barStyle="light-content" />
      <DarkScheme>
        <html.div style={[styles.screen, styles.safeArea(insets.top, insets.bottom)]}>
          {cameraReady ? (
            <CameraFeed device={device} paused={phase === "connecting"} onScan={readCodes} />
          ) : null}
          <html.div style={styles.top}>
            <Inset align="start">
              <GlassButton
                label="Close scanner"
                systemImage="xmark"
                iconOnly
                onPress={closeSheet}
              />
            </Inset>
          </html.div>
          <html.div style={styles.spacer} />
          <Inset>
            {cameraReady ? (
              <html.div style={styles.controls}>
                <ScanStatus phase={phase} />
                <html.div style={styles.manual}>
                  <GlassButton
                    label="Paste Link"
                    systemImage="doc.on.clipboard"
                    onPress={pasteLink}
                  />
                </html.div>
              </html.div>
            ) : (
              <CameraNotice
                hasCamera={device !== undefined}
                onAllow={allowCamera}
                onManual={pasteLink}
              />
            )}
          </Inset>
        </html.div>
      </DarkScheme>
    </View>
  );
}

function ScanStatus({ phase }: { phase: ScanPhase }) {
  const theme = useTheme();

  switch (phase) {
    case "looking":
      return (
        <html.div style={styles.status}>
          <html.span style={[textStyles.content, styles.centered]}>{SCAN_HINT}</html.span>
        </html.div>
      );
    case "invalid":
      return (
        <html.div role="alert" style={styles.status}>
          <Glyph name="exclamationmark.circle.fill" size="status" tone="errorInk" />
          <html.span style={[textStyles.content, textTones.errorInk, styles.centered]}>
            {INVALID_CODE}
          </html.span>
        </html.div>
      );
    case "connecting":
      return (
        <html.div style={styles.status}>
          <Loader size={iconSizes.status} color={theme.secondaryLabel} />
          <html.span style={[textStyles.content, textTones.secondaryLabel]}>
            Connecting{"\u2026"}
          </html.span>
        </html.div>
      );
    default: {
      const exhaustive: never = phase;

      return exhaustive;
    }
  }
}

function CameraNotice({
  hasCamera,
  onAllow,
  onManual,
}: {
  hasCamera: boolean;
  onAllow: () => void;
  onManual: () => void;
}) {
  const copy = hasCamera ? CAMERA_OFF : NO_CAMERA;

  return (
    <html.div style={styles.notice}>
      <html.p role="heading" style={[textStyles.title, styles.centered]}>
        {copy.title}
      </html.p>
      <html.p style={[textStyles.content, textTones.secondaryLabel, styles.centered]}>
        {copy.body}
      </html.p>
      <html.div style={styles.noticeActions}>
        {hasCamera ? <Button label="Allow Camera" onPress={onAllow} /> : null}
        <Button label="Paste Pairing Link" variant="secondary" onPress={onManual} />
      </html.div>
    </html.div>
  );
}

const fill = { flex: 1 } as const;

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.paper,
  },
  safeArea: (top: number, bottom: number) => ({
    paddingTop: top,
    paddingBottom: bottom + space.control,
  }),
  top: { paddingTop: space.slot },
  spacer: { flexGrow: 1 },
  controls: { display: "flex", flexDirection: "column", gap: space.gutter },
  manual: { display: "flex", flexDirection: "row", justifyContent: "center" },
  status: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.control,
    minHeight: sizes.target,
    paddingInline: space.gutter,
  },
  notice: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.glyphLabel,
    paddingTop: space.turn,
  },
  noticeActions: {
    display: "flex",
    flexDirection: "column",
    alignSelf: "center",
    width: "100%",
    maxWidth: sizes.actionColumn,
    gap: space.control,
    paddingTop: space.slot,
  },
  centered: { margin: 0, textAlign: "center", flexShrink: 1 },
});
