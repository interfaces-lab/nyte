import { useRef, useState } from "react";
import { AppState, Linking, Modal, StatusBar, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Camera,
  isScannedCode,
  useCameraDevice,
  useCameraPermission,
  useObjectOutput,
} from "react-native-vision-camera";
import type { ScannedObject, ScannedObjectType } from "react-native-vision-camera";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { tokens, themes, space, sizes, iconSizes, textStyles } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { parseScannedCode } from "./connection.ts";
import type { HostAddress } from "./connection.ts";
import { CAMERA_ASK, CAMERA_OFF, NO_CAMERA, SCAN_HINT } from "./connect-copy.ts";

const SCANNED_TYPES: ScannedObjectType[] = ["qr"];

const dark = themes.dark;

const camera = {
  reticle: 240,
  reticleCorner: 44,
  reticleStroke: 4,
  reticleRadius: 28,
} as const;

interface ScanSheetProps {
  visible: boolean;
  connecting: boolean;
  onClose: () => void;
  onScan: (address: HostAddress) => void;
  onManual: () => void;
}

export function ScanSheet({ visible, connecting, onClose, onScan, onManual }: ScanSheetProps) {
  return (
    <Modal
      visible={visible}
      presentationStyle="fullScreen"
      animationType="slide"
      onRequestClose={onClose}
    >
      {visible ? (
        <ScanSession
          connecting={connecting}
          onClose={onClose}
          onScan={onScan}
          onManual={onManual}
        />
      ) : null}
    </Modal>
  );
}

function ScanSession({ connecting, onClose, onScan, onManual }: Omit<ScanSheetProps, "visible">) {
  const insets = useSafeAreaInsets();
  const device = useCameraDevice("back");
  const { hasPermission, canRequestPermission } = useCameraPermission();
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const settled = useRef(false);
  const [found, setFound] = useState(false);
  const [error, setError] = useState<string>();

  const onObjectsScanned = (objects: ScannedObject[]) => {
    if (settled.current) return;

    for (const object of objects) {
      const value = isScannedCode(object) ? object.value : undefined;

      if (value === undefined) continue;

      try {
        const address = parseScannedCode(value);
        settled.current = true;
        setFound(true);
        setError(undefined);
        onScan(address);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "That code isn't a Nyte connection.");
      }

      return;
    }
  };

  const output = useObjectOutput({ types: SCANNED_TYPES, onObjectsScanned });

  useMountEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setForeground(state === "active"),
    );

    return () => subscription.remove();
  });

  const scanning = hasPermission && device !== undefined;
  const denied = device !== undefined && !hasPermission && !canRequestPermission;
  const notice = device === undefined ? NO_CAMERA : denied ? CAMERA_OFF : CAMERA_ASK;

  const status =
    error !== undefined ? (
      <html.div role="alert" style={styles.status}>
        <SymbolView
          name="exclamationmark.circle.fill"
          size={iconSizes.status}
          tintColor={dark.errorInk}
        />
        <html.span style={[textStyles.content, ink.errorInk, styles.centered]}>{error}</html.span>
      </html.div>
    ) : connecting ? (
      <html.div style={styles.status}>
        <Loader size={iconSizes.status} color={dark.secondaryLabel} />
        <html.span style={[textStyles.content, ink.secondaryLabel]}>Connecting…</html.span>
      </html.div>
    ) : scanning ? (
      <html.div style={styles.status}>
        <html.span style={[textStyles.content, ink.label, styles.centered]}>{SCAN_HINT}</html.span>
      </html.div>
    ) : null;

  return (
    <View style={fill}>
      <StatusBar barStyle="light-content" />
      <DarkScheme>
        <html.div style={[styles.screen, styles.safeArea(insets.top, insets.bottom)]}>
          {scanning ? (
            <Camera
              style={StyleSheet.absoluteFill}
              device={device}
              outputs={[output]}
              isActive={foreground && !found}
              onError={(cause) => setError(cause.message)}
            />
          ) : null}
          {scanning ? (
            <View style={StyleSheet.absoluteFill} pointerEvents="none">
              <html.div style={styles.frame} aria-hidden>
                <Reticle />
              </html.div>
            </View>
          ) : null}
          <html.div style={styles.top}>
            <Inset align="start">
              <GlassButton label="Close scanner" systemImage="xmark" iconOnly onPress={onClose} />
            </Inset>
          </html.div>
          <html.div style={styles.spacer} />
          {scanning ? (
            <Inset>
              <html.div style={styles.bottom}>
                {status}
                <Button label="Connect Manually" variant="secondary" onPress={onManual} />
              </html.div>
            </Inset>
          ) : (
            <Inset>
              <html.div style={styles.notice}>
                <html.h1 style={[textStyles.title, ink.label, styles.centered]}>
                  {notice.title}
                </html.h1>
                <html.p style={[textStyles.content, ink.secondaryLabel, styles.centered]}>
                  {notice.body}
                </html.p>
                {status}
                <html.div style={styles.actions}>
                  {denied ? (
                    <Button
                      label="Open Settings"
                      onPress={() => {
                        void Linking.openSettings().catch(() =>
                          setError("Couldn't open Settings."),
                        );
                      }}
                    />
                  ) : null}
                  <Button label="Connect Manually" variant="secondary" onPress={onManual} />
                </html.div>
              </html.div>
            </Inset>
          )}
        </html.div>
      </DarkScheme>
    </View>
  );
}

function Reticle() {
  return (
    <html.div style={styles.reticle}>
      <html.div style={styles.reticleRow}>
        <html.div style={[styles.corner, styles.topEdge, styles.startEdge, styles.topStart]} />
        <html.div style={[styles.corner, styles.topEdge, styles.endEdge, styles.topEnd]} />
      </html.div>
      <html.div style={styles.reticleRow}>
        <html.div
          style={[styles.corner, styles.bottomEdge, styles.startEdge, styles.bottomStart]}
        />
        <html.div style={[styles.corner, styles.bottomEdge, styles.endEdge, styles.bottomEnd]} />
      </html.div>
    </html.div>
  );
}

const fill = { flex: 1 } as const;

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    backgroundColor: dark.paper,
  },
  safeArea: (top: number, bottom: number) => ({
    paddingTop: top,
    paddingBottom: bottom + space.control,
  }),
  top: { paddingTop: space.slot },
  spacer: { flexGrow: 1 },
  frame: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  reticle: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    width: camera.reticle,
    height: camera.reticle,
  },
  reticleRow: { display: "flex", flexDirection: "row", justifyContent: "space-between" },
  corner: {
    width: camera.reticleCorner,
    height: camera.reticleCorner,
    borderStyle: "solid",
    borderColor: tokens.inkOnSolid,
    borderWidth: 0,
  },
  topEdge: { borderTopWidth: camera.reticleStroke },
  bottomEdge: { borderBottomWidth: camera.reticleStroke },
  startEdge: { borderLeftWidth: camera.reticleStroke },
  endEdge: { borderRightWidth: camera.reticleStroke },
  topStart: { borderTopLeftRadius: camera.reticleRadius },
  topEnd: { borderTopRightRadius: camera.reticleRadius },
  bottomStart: { borderBottomLeftRadius: camera.reticleRadius },
  bottomEnd: { borderBottomRightRadius: camera.reticleRadius },
  bottom: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: space.gutter,
  },
  status: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.control,
    minHeight: sizes.target,
  },
  notice: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.glyphLabel,
    paddingTop: space.turn,
  },
  actions: {
    display: "flex",
    flexDirection: "column",
    alignSelf: "stretch",
    gap: space.control,
    paddingTop: space.slot,
  },
  centered: { margin: 0, textAlign: "center", flexShrink: 1 },
});

const ink = css.create({
  label: { color: dark.label },
  secondaryLabel: { color: dark.secondaryLabel },
  errorInk: { color: dark.errorInk },
});
