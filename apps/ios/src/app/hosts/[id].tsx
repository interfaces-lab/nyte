import { useLocalSearchParams } from "expo-router";
import { useHost } from "../../computers/host-context.tsx";
import { HostFormScreen } from "../../computers/host-form-screen.tsx";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";
import { DEVICE } from "../../ui/device.ts";

export default function RenameHost() {
  const id = firstParam(useLocalSearchParams().id);
  const host = useHost().hosts.find((saved) => saved.id === id);

  if (host === undefined) {
    return (
      <NotFound
        title="Host not found"
        description={`This ${DEVICE} has no saved host by that link.`}
      />
    );
  }

  return <HostFormScreen mode={{ kind: "rename", host }} />;
}
