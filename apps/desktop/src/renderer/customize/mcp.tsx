import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPServer, ExtensionsMCPView as McpServerView } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Switch } from "@nyte-ai/ui/switch";
import { toast } from "@nyte-ai/ui/toast";
import { intent } from "@nyte-ai/ui/surface-theme";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import {
  beginMcpLogin,
  cancelLogin,
  runLogin,
  useLoginAttempt,
} from "../account/login-attempts.ts";
import { BrowserSignInPanel, ChoicePanel, PastePanel } from "../account/sign-in-panels.tsx";
import { useMutation } from "../lib/use-mutation.ts";
import { Empty, Section } from "./parts.tsx";
import { customizeStyles as styles } from "./customize.stylex.ts";
import { mcpLaunchLine, mcpServerConfig } from "./mcp-config.ts";

export function mcpNeedsAttention(server: McpServerView): boolean {
  return server.state === "needs_sign_in" || server.state === "failed";
}

function serverMeta(server: McpServerView): ReactNode {
  if (server.disabled === true || server.state === "off") {
    return <span {...props(text.sm, styles.meta, styles.metaQuiet)}>Off</span>;
  }

  if (server.state === "starting") {
    return <span {...props(text.sm, styles.meta, styles.metaQuiet)}>Starting…</span>;
  }

  if (server.state !== "connected") return null;
  const count = server.tools.length;

  return (
    <span {...props(text.sm, styles.meta)}>
      {count} {count === 1 ? "tool" : "tools"}
    </span>
  );
}

function McpServerRow({
  connection,
  server,
  onEdit,
}: {
  readonly connection: Connection;
  readonly server: McpServerView;
  readonly onEdit: (name: string) => void;
}): ReactElement {
  const login = `mcp:${server.name}`;
  const attempt = useLoginAttempt(login);
  const { state } = server;
  const off = server.disabled === true || state === "off";
  const failed = state === "failed" && !off;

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

  const launch = mcpLaunchLine(server);

  return (
    <div role="listitem" {...props(styles.row, hairline.blockStartBetween)}>
      <div {...props(styles.rowMain)}>
        <span {...props(styles.rowCopy)}>
          <span {...props(text.base, truncate, off ? styles.nameOff : styles.name)}>
            {server.name}
          </span>
          <span title={launch} {...props(text.sm, truncate, styles.detail)}>
            {launch}
          </span>
        </span>
        <span {...props(styles.controls)}>
          {serverMeta(server)}
          {attempt !== undefined ? (
            <Button
              size="sm"
              variant="outline"
              loading={attempt.cancelling}
              onClick={() => cancelLogin(login)}
            >
              Cancel
            </Button>
          ) : (
            state === "needs_sign_in" &&
            !off && (
              <Button
                size="sm"
                variant="outline"
                loading={signIn.isPending}
                onClick={() => signIn.mutate()}
              >
                Sign In
                <span {...props(srOnly)}> to {server.name}</span>
              </Button>
            )
          )}
          {!failed && (
            <span {...props(styles.reveal)}>
              <Button size="sm" variant="outline" onClick={() => onEdit(server.name)}>
                Edit
                <span {...props(srOnly)}> {server.name}</span>
              </Button>
            </span>
          )}
          <Switch
            label={server.name}
            checked={setEnabled.isPending ? setEnabled.variables : server.disabled !== true}
            disabled={setEnabled.isPending}
            onCheckedChange={(enabled) => setEnabled.mutate(enabled)}
          />
        </span>
      </div>
      {failed && (
        <div {...props(text.sm, intent.danger, styles.problem)}>
          <span {...props(styles.problemText)}>
            {server.url === undefined ? "Couldn\u2019t start" : "Couldn\u2019t connect"}
            {server.error === undefined || server.error === "" ? "" : `: ${server.error}`}
          </span>
          <Button size="sm" onClick={() => onEdit(server.name)}>
            Edit
            <span {...props(srOnly)}> {server.name}</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            loading={reconnect.isPending}
            onClick={() => reconnect.mutate()}
          >
            Reconnect
            <span {...props(srOnly)}> {server.name}</span>
          </Button>
        </div>
      )}
      {attempt?.choice !== undefined ? (
        <ChoicePanel key={attempt.choice.step} login={login} choice={attempt.choice} />
      ) : attempt?.prompt !== undefined ? (
        <PastePanel key={attempt.prompt.step} login={login} prompt={attempt.prompt} />
      ) : (
        attempt?.browser !== undefined && (
          <BrowserSignInPanel login={login} browser={attempt.browser} />
        )
      )}
    </div>
  );
}

export function McpServersTab({
  connection,
  servers,
  term,
  onEdit,
}: {
  readonly connection: Connection;
  readonly servers: readonly McpServerView[];
  readonly term: string;
  readonly onEdit: (name: string) => void;
}): ReactElement {
  if (servers.length === 0) {
    return term === "" ? (
      <Empty title="No MCP servers yet.">
        An MCP server gives every chat more tools, such as your issue tracker or a database.
      </Empty>
    ) : (
      <Empty title={`No MCP servers match \u201C${term}\u201D`} />
    );
  }

  return (
    <Section title="Servers">
      {servers.map((server) => (
        <McpServerRow key={server.name} connection={connection} server={server} onEdit={onEdit} />
      ))}
    </Section>
  );
}
