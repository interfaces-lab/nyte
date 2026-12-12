import { HostFormScreen } from "../computers/host-form-screen.tsx";

/** Pairing by pasting the link the Mac shows. */
export default function Connect() {
  return <HostFormScreen mode={{ kind: "paste" }} />;
}
