import { Modal, StyleSheet, View } from "react-native";

/**
 * A blank, transparent window the popover steps behind while iOS shows a permission prompt or a
 * picker. The popover lives in a window over the keyboard, which would cover the system UI.
 */
export function PermissionHandoff({
  presenting,
  onShow,
  onDismiss,
  onRequestClose,
}: {
  presenting: boolean;
  onShow: () => void;
  onDismiss: () => void;
  onRequestClose: () => void;
}) {
  return (
    <Modal
      visible={presenting}
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      onShow={onShow}
      onDismiss={onDismiss}
      onRequestClose={onRequestClose}
    >
      <View style={frame.fill} />
    </Modal>
  );
}

const frame = StyleSheet.create({ fill: { flex: 1 } });
