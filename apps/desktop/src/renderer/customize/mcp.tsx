import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPServer, ExtensionsMCPView as McpServerView } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Switch } from "@nyte-ai/ui/switch";
import { toast } from "@nyte-ai/ui/toast";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import {
  beginMcpLogin,
  cancelLogin,
  runLogin,
  useLoginAttempt,
} from "../account/login-attempts.ts";
import { BrowserSignInPanel } from "../account/sign-in-panels.tsx";
import { useMutation } from "../lib/use-mutation.ts";
import { ConnectionRow, ConnectionStatus } from "../settings/connection-list.tsx";
import { Chips, Details, ExpandButton, Field, Notice, Section, Wide } from "./parts.tsx";
import { customizeStyles as styles } from "./customize.stylex.ts";
import { mcpLaunchLine, mcpServerConfig } from "./mcp-config.ts";

export function mcpNeedsAttention(server: McpServerView): boolean {
  return server.state === "needs_sign_in" || server.state === "failed";
}

function serverStatus(server: McpServerView): ReactNode {
  switch (server.state) {
    case "off":
      return <ConnectionStatus tone="off">Off</ConnectionStatus>;
    case "starting":
      return <ConnectionStatus tone="off">Connecting…</ConnectionStatus>;
    case "connected":
      return (
        <>
          <ConnectionStatus tone="on">Connected</ConnectionStatus>
          {` · ${String(server.tools.length)} ${server.tools.length === 1 ? "tool" : "tools"}`}
        </>
      );
    case "needs_sign_in":
      return <ConnectionStatus tone="warn">Needs sign-in</ConnectionStatus>;
    case "failed":
      return <ConnectionStatus tone="err">Couldn&rsquo;t connect</ConnectionStatus>;
    default: {
      const exhaustive: never = server.state;

      return exhaustive;
    }
  }
}

function McpServerRow({
  connection,
  server,
}: {
  readonly connection: Connection;
  readonly server: McpServerView;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const login = `mcp:${server.name}`;
  const attempt = useLoginAttempt(login);
  const { state } = server;

  const signIn = useMutation({
    mutationFn: () =>
      runLogin(login, { kind: "browser" }, () => beginMcpLogin(connection, server.name)),
    onError: (error) =>
      toast.add({
        type: "error",
        title: `Couldn't sign in to ${server.name}. Try again.`,
        description: error.message,
      }),
  });

  const setEnabled = useMutation({
    mutationFn: async (enabled: boolean) => {
      const config: ExtensionsMCPServer = { ...mcpServerConfig(server), disabled: !enabled };
      await connection.call("mcp.add", config);
    },
    onError: (error, enabled) =>
      toast.add({
        type: "error",
        title: `Couldn't turn ${server.name} ${enabled ? "on" : "off"}`,
        description: error.message,
      }),
  });

  const reconnect = useMutation({
    mutationFn: async () => {
      await connection.call("mcp.reconnect", { name: server.name });
    },
    onError: (error) =>
      toast.add({
        type: "error",
        title: `Couldn't reconnect ${server.name}`,
        description: error.message,
      }),
  });

  const tools = state === "connected" ? server.tools : [];
  const launch = mcpLaunchLine(server);

  return (
    <ConnectionRow
      glyph={<Icon name="mcp" size="md" />}
      title={server.name}
      detail={serverStatus(server)}
      control={
        <span {...props(styles.controls)}>
          {attempt !== undefined ? (
            <Button
              variant="outline"
              loading={attempt.cancelling}
              onClick={() => cancelLogin(login)}
            >
              Cancel
            </Button>
          ) : (
            state === "needs_sign_in" && (
              <Button variant="outline" loading={signIn.isPending} onClick={() => signIn.mutate()}>
                Sign In
                <span {...props(srOnly)}> to {server.name}</span>
              </Button>
            )
          )}
          <ExpandButton name={server.name} open={open} onToggle={() => setOpen((was) => !was)} />
          <Switch
            label={server.name}
            checked={setEnabled.isPending ? setEnabled.variables : server.disabled !== true}
            disabled={setEnabled.isPending}
            onCheckedChange={(enabled) => setEnabled.mutate(enabled)}
          />
        </span>
      }
      expansion={
        attempt?.browser !== undefined ? (
          <BrowserSignInPanel login={login} browser={attempt.browser} />
        ) : open ? (
          <Details>
            {state === "failed" && server.error !== undefined && (
              <Wide>
                <pre {...props(styles.trace)}>{server.error}</pre>
              </Wide>
            )}
            {tools.length > 0 && (
              <Field label={tools.length === 1 ? "Tool" : "Tools"}>
                <Chips names={tools} label={`${server.name} tools`} />
              </Field>
            )}
            <Field label={server.url === undefined ? "Command" : "URL"}>
              <span {...props(styles.path)}>{launch}</span>
            </Field>
            {state !== "off" && (
              <Wide>
                <Button
                  variant="outline"
                  icon="refresh"
                  loading={reconnect.isPending}
                  onClick={() => reconnect.mutate()}
                >
                  Reconnect
                </Button>
              </Wide>
            )}
          </Details>
        ) : undefined
      }
    />
  );
}

export function McpServersTab({
  connection,
  servers,
  term,
}: {
  readonly connection: Connection;
  readonly servers: readonly McpServerView[];
  readonly term: string;
}): ReactElement {
  if (servers.length === 0) {
    return term === "" ? (
      <Notice>No MCP servers yet.</Notice>
    ) : (
      <Notice>No MCP servers match &ldquo;{term}&rdquo;</Notice>
    );
  }

  return (
    <Section title="Servers">
      {servers.map((server) => (
        <McpServerRow key={server.name} connection={connection} server={server} />
      ))}
    </Section>
  );
}
