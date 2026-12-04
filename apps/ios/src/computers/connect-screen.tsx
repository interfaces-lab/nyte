import { useState } from "react";
import { ConnectWelcome } from "./connect-welcome.tsx";
import { HostSheets, useScanStart } from "./host-sheets.tsx";
import type { HostSheet } from "./host-sheets.tsx";

/** Pairing, the one screen the app shows with no host saved. */
export function ConnectScreen({ notice }: { notice: string | undefined }) {
  const [sheet, setSheet] = useState<HostSheet>();
  const scan = useScanStart(setSheet);

  return (
    <>
      <ConnectWelcome
        notice={notice}
        onScan={() => void scan()}
        onManual={() => setSheet({ kind: "connect", initial: undefined })}
      />
      <HostSheets sheet={sheet} onChange={setSheet} />
    </>
  );
}
