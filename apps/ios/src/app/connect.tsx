import { useLocalSearchParams } from "expo-router";
import { failureFromParam } from "../computers/connect-copy.ts";
import { HostFormScreen } from "../computers/host-form-screen.tsx";
import { firstParam } from "../ui/route-params.ts";

/** Add Host. A pairing link `nyte://connect?url=…` lands here with the address filled in. */
export default function Connect() {
  const { url, failure } = useLocalSearchParams();
  const address = firstParam(url) ?? "";

  return (
    <HostFormScreen
      mode={{ kind: "add", address, failure: failureFromParam(firstParam(failure), address) }}
    />
  );
}
