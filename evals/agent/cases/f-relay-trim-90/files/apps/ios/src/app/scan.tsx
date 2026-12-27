import { CameraView, useCameraPermissions } from "expo-camera";
import { useRef } from "react";
import { Button, Text, View } from "react-native";

import { hostCall } from "../relay/relay-socket";

/** Pairs by the QR code on the computer's screen. */
export function ScanScreen({ onPaired }: { onPaired: (host: string) => void }) {
  const [permission, askPermission] = useCameraPermissions();
  const isBusy = useRef(false);
  if (permission?.granted !== true) {
    return (
      <View>
        <Text>Nyte uses the camera to scan the code on your computer.</Text>
        <Button onPress={() => void askPermission()} title="Continue" />
      </View>
    );
  }
  return (
    <CameraView
      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
      onBarcodeScanned={async ({ data }) => {
        if (isBusy.current) return;
        isBusy.current = true;
        const answer = await hostCall("pairing.scan", { data });
        isBusy.current = false;
        if (answer.kind === "ok") onPaired(answer.text);
      }}
      style={{ flex: 1 }}
    />
  );
}
