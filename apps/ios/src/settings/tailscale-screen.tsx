import { Alert } from "react-native";
import { Button, Form, LabeledContent, Picker, Section, Text } from "@expo/ui/swift-ui";
import { foregroundStyle, pickerStyle, tag, textSelection } from "@expo/ui/swift-ui/modifiers";
import {
  nodeStatusLabel,
  ROUTE_CHOICES,
  ROUTE_FOOTER,
  SIGN_OUT_CONFIRM,
} from "../computers/connect-copy.ts";
import { tailnet, useTailnet } from "../computers/tailnet.ts";
import type { TailnetStatus } from "../computers/tailnet.ts";
import type { TailnetRoute } from "../computers/tailnet-gate.ts";
import { toast } from "../ui/toast.tsx";
import { useTheme } from "../ui/theme.ts";
import { pageModifiers } from "./setting-rows.tsx";
import { DEVICE } from "../ui/device.ts";

/**
 * Settings › Tailscale: how this iPhone joins the tailnet, and, when Nyte joins it itself, the
 * device it joined as, with sign-in and sign-out.
 */
export function TailscalePage() {
  const theme = useTheme();
  const { route, status } = useTailnet();
  const current = route ?? "builtIn";

  return (
    <Form modifiers={pageModifiers("Tailscale", theme)}>
      <Section footer={<Text>{ROUTE_FOOTER}</Text>}>
        <Picker
          label="Connect Through"
          selection={current}
          onSelectionChange={(next: TailnetRoute) => tailnet.choose(next)}
          modifiers={[pickerStyle("menu")]}
        >
          {ROUTE_CHOICES.map((choice) => (
            <Text key={choice.value} modifiers={[tag(choice.value)]}>
              {choice.label}
            </Text>
          ))}
        </Picker>
      </Section>
      {current === "builtIn" ? <NodeSection status={status} /> : null}
    </Form>
  );
}

function NodeSection({ status }: { status: TailnetStatus }) {
  const theme = useTheme();

  return (
    <Section title={`This ${DEVICE}`} footer={<NodeFooter status={status} />}>
      <LabeledContent label="Status">
        <Text>{nodeStatusLabel(status)}</Text>
      </LabeledContent>
      {status.state === "running" ? (
        <>
          <LabeledContent label="Device">
            <Text modifiers={[textSelection(true)]}>{status.name}</Text>
          </LabeledContent>
          <LabeledContent label="Tailnet">
            <Text>{status.tailnet}</Text>
          </LabeledContent>
          <LabeledContent label="Account">
            <Text>{status.login}</Text>
          </LabeledContent>
        </>
      ) : null}
      <NodeAction status={status} />
      {status.state === "error" ? (
        <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>{status.message}</Text>
      ) : null}
    </Section>
  );
}

function NodeAction({ status }: { status: TailnetStatus }) {
  switch (status.state) {
    case "needsLogin":
      return <Button label="Sign In to Tailscale" onPress={() => void signIn()} />;
    case "error":
    case "stopped":
      return <Button label="Start Tailscale" onPress={() => void signIn()} />;
    case "running":
    case "needsApproval":
      return (
        // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
        <Button role="destructive" label="Sign Out" onPress={confirmSignOut} />
      );
    case "starting":
      return null;
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

function NodeFooter({ status }: { status: TailnetStatus }) {
  return status.state === "needsApproval" ? (
    <Text>{`A tailnet admin approves this ${DEVICE} at login.tailscale.com/admin/machines.`}</Text>
  ) : (
    <Text>Sign in with the Tailscale account your computer uses.</Text>
  );
}

async function signIn(): Promise<void> {
  const result = await tailnet.signIn();

  if (result.kind === "failed") toast.error("Couldn’t sign in to Tailscale", result.message);
}

function confirmSignOut(): void {
  Alert.alert(SIGN_OUT_CONFIRM.title, SIGN_OUT_CONFIRM.body, [
    { text: "Cancel", style: "cancel" },
    {
      text: "Sign Out",
      style: "destructive",
      onPress: () =>
        void tailnet
          .signOut()
          .catch(() => toast.error("Couldn’t sign out of Tailscale", "Try again.")),
    },
  ]);
}
