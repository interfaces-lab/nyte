import { useLocalSearchParams } from "expo-router";
import { parsePairingLink } from "@nyte-ai/sdk/connect";
import type { PairingLink } from "@nyte-ai/sdk/connect";
import { PairingCodeScreen } from "../computers/pairing-code-screen.tsx";
import { NotFound } from "../ui/not-found.tsx";
import { firstParam } from "../ui/route-params.ts";

export default function Pair() {
  const query = Object.entries(useLocalSearchParams()).map(
    ([key, value]) => `${key}=${encodeURIComponent(firstParam(value) ?? "")}`,
  );
  const link = readLink(`nyte://pair?${query.join("&")}`);

  if (typeof link === "string") return <NotFound title="Can’t pair" description={link} />;

  return <PairingCodeScreen link={link} />;
}

function readLink(text: string): PairingLink | string {
  try {
    return parsePairingLink(text);
  } catch (cause) {
    return cause instanceof Error ? cause.message : "That pairing link doesn’t work.";
  }
}
