import { DiagnosticIcon } from "@nyte-ai/ui/editor/diagnostic";

export function Component() {
  return (
    <>
      <DiagnosticIcon severity="error" />
      <DiagnosticIcon severity="warning" />
      <DiagnosticIcon severity="information" />
      <DiagnosticIcon severity="hint" />
    </>
  );
}
