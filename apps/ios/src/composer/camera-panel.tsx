import { useRef, useState } from "react";
import { AccessibilityInfo, AppState, Linking, Pressable, StyleSheet, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { css, html } from "react-strict-dom";
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  usePhotoOutput,
} from "react-native-vision-camera";
import { prepareImage } from "../media/attachments.ts";
import type { PreparedImage } from "../media/attachments.ts";
import { Button } from "../ui/button.tsx";
import { Inset } from "../ui/layout.tsx";
import { tokens, useTheme, space, radii, textStyles } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";

const SHUTTER = { outer: 56, ring: 4, inner: 44, rise: 20 } as const;

/**
 * The attachment surface's camera: a live preview and a shutter that grows in as the panel opens, on
 * the dark backdrop the surrounding `DarkScheme` draws in. A taken photo is prepared like a picked
 * one and handed to `onCapture`.
 */
export function CameraPanel({
  disabled,
  extend,
  onCapture,
  onCapturing,
}: {
  disabled: boolean;
  extend: SharedValue<number>;
  onCapture: (image: PreparedImage) => void;
  onCapturing: (capturing: boolean) => void;
}) {
  const theme = useTheme();
  const device = useCameraDevice("back");
  const permission = useCameraPermission();
  const output = usePhotoOutput({ qualityPrioritization: "balanced" });
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [active, setActive] = useState(AppState.currentState === "active");
  const mounted = useRef(true);
  const live = permission.hasPermission && device !== undefined;
  const shootable = live && ready && active && !disabled && !capturing;

  useMountEffect(() => {
    mounted.current = true;
    const subscription = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );

    return () => {
      mounted.current = false;
      subscription.remove();
    };
  });

  const settle = (failed: boolean) => {
    if (!mounted.current) return;
    setCapturing(false);
    onCapturing(false);

    if (failed) setFailure("Couldn't take photo. Try again.");
  };

  const capture = () => {
    if (!shootable) return;
    setCapturing(true);
    onCapturing(true);
    setFailure(undefined);
    AccessibilityInfo.announceForAccessibility("Taking photo");

    void output
      .capturePhotoToFile({ flashMode: "off" }, {})
      .then((photo) => prepareImage(photo.filePath))
      .then(
        (image) => {
          settle(false);

          if (mounted.current) onCapture(image);
        },
        () => settle(true),
      );
  };

  const backdrop = { backgroundColor: theme.paper };

  if (!live) {
    return (
      <View style={[frame.fill, frame.centered, backdrop]}>
        <Unavailable
          title={permission.hasPermission ? "Camera unavailable" : "Camera access is off"}
          actions={
            permission.hasPermission
              ? []
              : [
                  {
                    label: "Open Settings",
                    prominent: true,
                    onPress: () => void Linking.openSettings(),
                  },
                ]
          }
        />
      </View>
    );
  }

  return (
    <View style={[frame.fill, backdrop]}>
      <Camera
        style={StyleSheet.absoluteFill}
        device={device}
        outputs={[output]}
        isActive={active}
        onStarted={() => setReady(true)}
        onStopped={() => setReady(false)}
      />
      {failure === undefined ? null : <CaptureFailure message={failure} onRetry={capture} />}
      <Shutter extend={extend} enabled={shootable} capturing={capturing} onPress={capture} />
    </View>
  );
}

function CaptureFailure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View pointerEvents="box-none" style={frame.top}>
      <Inset>
        <html.div style={styles.failure}>
          <html.p role="alert" style={[textStyles.content, styles.message]}>
            {message}
          </html.p>
          <Button size="lg" variant="outline" onClick={onRetry}>
            Try again
          </Button>
        </html.div>
      </Inset>
    </View>
  );
}

function Shutter({
  extend,
  enabled,
  capturing,
  onPress,
}: {
  extend: SharedValue<number>;
  enabled: boolean;
  capturing: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  const rise = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(extend.get(), [0, 0.6, 1], [SHUTTER.rise, SHUTTER.rise, 0]) },
      { scale: interpolate(extend.get(), [0, 0.6, 1], [0, 0, 1]) },
    ],
  }));

  return (
    <Animated.View style={[frame.shutter, rise]} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Take photo"
        accessibilityState={{ busy: capturing, disabled: !enabled }}
        disabled={!enabled}
        onPress={onPress}
        style={[frame.ring, { borderColor: theme.inkOnSolid }]}
      >
        <View style={[frame.button, { backgroundColor: theme.inkOnSolid }]} />
      </Pressable>
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  centered: { justifyContent: "center" },
  top: { ...StyleSheet.absoluteFill, paddingTop: space.gutter },
  shutter: {
    ...StyleSheet.absoluteFill,
    justifyContent: "flex-end",
    alignItems: "center",
    paddingBottom: space.gutter,
  },
  ring: {
    width: SHUTTER.outer,
    height: SHUTTER.outer,
    borderRadius: radii.capsule,
    borderWidth: SHUTTER.ring,
    justifyContent: "center",
    alignItems: "center",
  },
  button: { width: SHUTTER.inner, height: SHUTTER.inner, borderRadius: radii.capsule },
});

const styles = css.create({
  failure: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.control,
    padding: space.gutter,
    borderRadius: radii.card,
    borderCurve: "continuous",
    backgroundColor: tokens.elevated,
    boxShadow: tokens.elevatedShadow,
  },
  message: { margin: 0, textAlign: "start" },
});
