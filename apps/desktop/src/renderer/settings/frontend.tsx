import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { Stack } from "@nyte-ai/ui/stack";
import { Text } from "@nyte-ai/ui/text";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import type { ShellFrontend } from "../../shared/bridge-contract.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useShellValue } from "../lib/shell-value.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { SettingsRow, SettingsSection } from "./rows.tsx";

type Choice = { readonly kind: "build" } | Exclude<ShellFrontend, { kind: "build" }>;

/** Chooses the frontend for chat windows, even when the current frontend cannot load. */
export function FrontendSettings(): ReactElement | null {
  const shell = getShellBridge();
  const current = useShellValue<ShellFrontend | null>(
    () => shell.getFrontend(),
    (listener) => shell.onFrontendChange(listener),
  );

  if (current === undefined) return null;
  if (current === null) return <Text>Open the desktop app to choose a frontend.</Text>;

  return <FrontendChoices key={sourceName(current)} current={current} />;
}

function FrontendChoices({ current }: { readonly current: ShellFrontend }): ReactElement {
  const shell = getShellBridge();
  const address = useId();
  const error = useId();
  const [url, setUrl] = useState(current.kind === "server" ? current.url : "");
  const [problem, setProblem] = useState<string>();
  const change = useMutation({
    mutationFn: async (choice: Choice) => {
      setProblem(undefined);
      if (choice.kind !== "build") return shell.setFrontend(choice);
      const folder = await shell.pickFolder(current.kind === "build" ? current.folder : undefined);

      if (folder !== null) await shell.setFrontend({ kind: "build", folder });
    },
    onError: (cause) => setProblem(errorMessage(cause)),
  });
  const failure =
    problem === undefined ? undefined : (
      <Text tone="danger" id={error} role="alert">
        {problem}
      </Text>
    );
  const invalid = change.variables?.kind === "server" && failure !== undefined;
  const disabled =
    change.isPending ||
    url.trim() === "" ||
    (current.kind === "server" && current.url === url.trim());

  return (
    <>
      <SettingsSection note="Settings and Nyte Code always use the default frontend.">
        <SettingsRow
          title="Chat Windows"
          description={sourceName(current)}
          detail={change.variables?.kind === "default" ? failure : undefined}
        >
          {current.kind !== "default" && (
            <Button
              variant="outline"
              pill
              disabled={change.isPending}
              onClick={() => change.mutate({ kind: "default" })}
            >
              Restore Default
            </Button>
          )}
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Custom Frontend">
        <SettingsRow
          title="Build Folder"
          description="The folder must contain index.html."
          detail={change.variables?.kind === "build" ? failure : undefined}
        >
          <Button
            variant="outline"
            pill
            disabled={change.isPending}
            onClick={() => change.mutate({ kind: "build" })}
          >
            Choose Folder…
          </Button>
        </SettingsRow>
        <SettingsRow
          title={<label htmlFor={address}>Development Server</label>}
          description="Enter the local HTTP address of your frontend."
          controlWidth="wide"
          detail={invalid ? failure : undefined}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              change.mutate({ kind: "server", url: url.trim() });
            }}
          >
            <Stack direction="row" align="center">
              <Input
                id={address}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="http://localhost:5173"
                value={url}
                disabled={change.isPending}
                state={invalid ? "invalid" : "default"}
                aria-describedby={invalid ? error : undefined}
                onChange={(event) => {
                  setProblem(undefined);
                  setUrl(event.currentTarget.value);
                }}
              />
              <Button type="submit" variant="outline" pill disabled={disabled}>
                Connect
              </Button>
            </Stack>
          </form>
        </SettingsRow>
      </SettingsSection>
    </>
  );
}

function sourceName(current: ShellFrontend): string {
  switch (current.kind) {
    case "default":
      return "Default frontend";
    case "build":
      return current.folder;
    case "server":
      return current.url;
  }
}
