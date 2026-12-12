import { useSyncExternalStore } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { Camera, useObjectOutput } from "react-native-vision-camera";
import type { CameraDevice, ScannedObject, ScannedObjectType } from "react-native-vision-camera";
import { css, html } from "react-strict-dom";
import { tokens } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";

const SCANNED_TYPES: ScannedObjectType[] = ["qr"];

const reticle = { size: 240, corner: 44, stroke: 4, radius: 28 } as const;

/** The live camera filling the scanner, with the reticle over it. It stops in the background and while `paused`. */
export function CameraFeed({
  device,
  paused,
  onScan,
}: {
  device: CameraDevice;
  paused: boolean;
  onScan: (objects: ScannedObject[]) => void;
}) {
  const foreground = useSyncExternalStore(
    subscribeAppState,
    () => AppState.currentState === "active",
  );

  const output = useObjectOutput({ types: SCANNED_TYPES, onObjectsScanned: onScan });

  return (
    <>
      <Camera
        style={StyleSheet.absoluteFill}
        device={device}
        outputs={[output]}
        isActive={foreground && !paused}
        onError={(cause) => toast.error("The camera stopped", cause.message)}
      />
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <html.div style={styles.frame} aria-hidden>
          <html.div style={styles.reticle}>
            <html.div style={styles.reticleRow}>
              <html.div style={[styles.corner, styles.topStart]} />
              <html.div style={[styles.corner, styles.topEnd]} />
            </html.div>
            <html.div style={styles.reticleRow}>
              <html.div style={[styles.corner, styles.bottomStart]} />
              <html.div style={[styles.corner, styles.bottomEnd]} />
            </html.div>
          </html.div>
        </html.div>
      </View>
    </>
  );
}

function subscribeAppState(listener: () => void): () => void {
  const subscription = AppState.addEventListener("change", listener);

  return () => subscription.remove();
}

const styles = css.create({
  frame: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  reticle: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    width: reticle.size,
    height: reticle.size,
  },
  reticleRow: { display: "flex", flexDirection: "row", justifyContent: "space-between" },
  corner: {
    width: reticle.corner,
    height: reticle.corner,
    borderStyle: "solid",
    borderColor: tokens.inkOnSolid,
    borderWidth: 0,
  },
  topStart: {
    borderTopWidth: reticle.stroke,
    borderLeftWidth: reticle.stroke,
    borderTopLeftRadius: reticle.radius,
  },
  topEnd: {
    borderTopWidth: reticle.stroke,
    borderRightWidth: reticle.stroke,
    borderTopRightRadius: reticle.radius,
  },
  bottomStart: {
    borderBottomWidth: reticle.stroke,
    borderLeftWidth: reticle.stroke,
    borderBottomLeftRadius: reticle.radius,
  },
  bottomEnd: {
    borderBottomWidth: reticle.stroke,
    borderRightWidth: reticle.stroke,
    borderBottomRightRadius: reticle.radius,
  },
});
