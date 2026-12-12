import { useLocalSearchParams } from "expo-router";
import { ConnectionScreen } from "../computers/connection-screen.tsx";
import { firstParam } from "../ui/route-params.ts";

export default function Connection() {
  const from = firstParam(useLocalSearchParams().from);
  return <ConnectionScreen fromSettings={from === "settings"} />;
}
