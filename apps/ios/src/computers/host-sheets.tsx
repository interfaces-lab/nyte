import { useRef } from "react";
import { View } from "react-native";
import { BottomSheet, RNHostView } from "@expo/ui";
import { useCameraPermission } from "react-native-vision-camera";
import { useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import type { ConnectFailure } from "./connect-copy.ts";
import type { Connection } from "./connection.ts";
import { ConnectionForm, verifyConnection } from "./connection-form.tsx";
import { ScanSheet } from "./scan-sheet.tsx";

export type HostSheet =
  | { readonly kind: "scan"; readonly connecting?: Connection }
  | {
      readonly kind: "connect";
      readonly initial: Connection | undefined;
      readonly replacing?: Connection;
      readonly failure?: ConnectFailure;
    }
  | { readonly kind: "edit"; readonly connection: Connection };

/** Asks for the camera before the scanner opens, so the sheet never opens onto a prompt. */
export function useScanStart(open: (sheet: HostSheet) => void) {
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission();

  return async () => {
    if (!hasPermission && canRequestPermission) await requestPermission().catch(() => false);
    open({ kind: "scan" });
  };
}

export function HostSheets({
  sheet,
  onChange,
}: {
  sheet: HostSheet | undefined;
  onChange: (next: HostSheet | undefined) => void;
}) {
  const theme = useTheme();
  const attempt = useRef<AbortController>(undefined);
  const form = sheet?.kind === "connect" || sheet?.kind === "edit" ? sheet : undefined;

  function stop() {
    attempt.current?.abort();
    attempt.current = undefined;
  }

  useMountEffect(() => stop);

  async function connectScanned(scanned: Connection) {
    if (attempt.current !== undefined) return;

    const controller = new AbortController();
    attempt.current = controller;
    onChange({ kind: "scan", connecting: scanned });
    const outcome = await verifyConnection(scanned, controller, undefined);

    if (attempt.current !== controller) return;
    attempt.current = undefined;

    if (outcome.kind === "connected") {
      onChange(undefined);

      return;
    }

    onChange({ kind: "connect", initial: scanned, failure: outcome });
  }

  return (
    <>
      <ScanSheet
        visible={sheet?.kind === "scan"}
        connecting={sheet?.kind === "scan" && sheet.connecting !== undefined}
        onClose={() => {
          stop();
          onChange(undefined);
        }}
        onManual={() => {
          stop();
          onChange({ kind: "connect", initial: undefined });
        }}
        onScan={(scanned) => void connectScanned(scanned)}
      />
      <BottomSheet
        isPresented={form !== undefined}
        onDismiss={() => onChange(undefined)}
        snapPoints={form?.kind === "edit" ? ["half", "full"] : ["full"]}
        containerColor={theme.groupedSheet}
      >
        <RNHostView>
          <View>
            {form === undefined ? null : (
              <ConnectionForm
                mode={
                  form.kind === "edit"
                    ? { kind: "edit", connection: form.connection }
                    : {
                        kind: "connect",
                        initial: form.initial,
                        replacing: form.replacing,
                        failure: form.failure,
                      }
                }
                onSaved={() => onChange(undefined)}
                onClose={() => onChange(undefined)}
              />
            )}
          </View>
        </RNHostView>
      </BottomSheet>
    </>
  );
}
