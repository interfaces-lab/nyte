import { useLocalSearchParams } from "expo-router";
import { pairingLink } from "../computers/connection.ts";
import type { PairingLink } from "../computers/connection.ts";
import { PairingCodeScreen } from "../computers/pairing-code-screen.tsx";
import { NotFound } from "../ui/not-found.tsx";
import { firstParam } from "../ui/route-params.ts";

/** Pairing with the server a `nyte://pair` link names, from the scanner, a pasted link or the system camera. */
export default function Pair() {
  const params = useLocalSearchParams();
  const link = readLink({
    address: firstParam(params.address),
    server: firstParam(params.server),
    name: firstParam(params.name),
    token: firstParam(params.token),
  });

  if (typeof link === "string") return <NotFound title="Can’t pair" description={link} />;

  return <PairingCodeScreen link={link} />;
}

function readLink(values: Parameters<typeof pairingLink>[0]): PairingLink | string {
  try {
    return pairingLink(values);
  } catch (cause) {
    return cause instanceof Error ? cause.message : "That pairing link doesn’t work.";
  }
}
