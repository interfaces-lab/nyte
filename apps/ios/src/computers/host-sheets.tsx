import { View } from "react-native";
import { BottomSheet, RNHostView } from "@expo/ui";
import { useCameraPermission } from "react-native-vision-camera";
import type { Connection } from "./connection.ts";
import { ConnectionForm } from "./connection-form.tsx";
import { ScanSheet } from "./scan-sheet.tsx";

export type HostSheet =
  | { readonly kind: "scan" }
  | {
      readonly kind: "connect";
      readonly initial: Connection | undefined;
      readonly now: boolean;
      readonly replacing?: Connection;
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
  const form = sheet?.kind === "connect" || sheet?.kind === "edit" ? sheet : undefined;

  return (
    <>
      <ScanSheet
        visible={sheet?.kind === "scan"}
        onClose={() => onChange(undefined)}
        onManual={() => onChange({ kind: "connect", initial: undefined, now: false })}
        onScan={(scanned) => onChange({ kind: "connect", initial: scanned, now: true })}
      />
      <BottomSheet isPresented={form !== undefined} onDismiss={() => onChange(undefined)}>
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
                        now: form.now,
                        replacing: form.replacing,
                      }
                }
                onSaved={() => onChange(undefined)}
              />
            )}
          </View>
        </RNHostView>
      </BottomSheet>
    </>
  );
}
