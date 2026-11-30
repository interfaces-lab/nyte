import { useState } from "react";
import { ConnectWelcome } from "./connect-welcome.tsx";
import type { HostRecovery } from "./host-context.tsx";
import { HostSheets, useScanStart } from "./host-sheets.tsx";
import type { HostSheet } from "./host-sheets.tsx";

export function ConnectScreen({
  notice,
  recovery,
}: {
  notice: string | undefined;
  recovery: HostRecovery | undefined;
}) {
  const [sheet, setSheet] = useState<HostSheet>();
  const scan = useScanStart(setSheet);

  return (
    <>
      <ConnectWelcome
        notice={notice}
        recovery={recovery}
        onScan={() => void scan()}
        onManual={() =>
          setSheet({
            kind: "connect",
            initial: recovery?.connection,
            now: false,
            replacing: recovery?.connection,
          })
        }
      />
      <HostSheets sheet={sheet} onChange={setSheet} />
    </>
  );
}
