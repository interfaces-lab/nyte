import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPView as McpServerView } from "@nyte-ai/sdk/server";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Input } from "@nyte-ai/ui/input";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { intent } from "@nyte-ai/ui/surface-theme";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useMutation } from "../lib/use-mutation.ts";
import { customizeStyles as styles } from "./customize.stylex.ts";
import {
  EMPTY_MCP_FORM,
  mcpForm,
  mcpFormProblem,
  mcpFormServer,
  mcpNameProblem,
  mcpServerConfig,
  mcpVariable,
} from "./mcp-config.ts";
import type { McpForm, McpTransport, McpVariable } from "./mcp-config.ts";

function Field({
  label,
  htmlFor,
  labelId,
  top = false,
  children,
}: {
  readonly label: string;
  readonly htmlFor?: string;
  readonly labelId?: string;
  readonly top?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div {...props(styles.field, top && styles.fieldTop)}>
      <label
        id={labelId}
        htmlFor={htmlFor}
        {...props(text.base, styles.fieldLabel, top && styles.fieldLabelTop)}
      >
        {label}
      </label>
      <div {...props(styles.fieldControl)}>{children}</div>
    </div>
  );
}

function Variables({
  rows,
  noun,
  keyPlaceholder,
  onChange,
}: {
  readonly rows: readonly McpVariable[];
  readonly noun: "Variable" | "Header";
  readonly keyPlaceholder: string;
  readonly onChange: (rows: readonly McpVariable[]) => void;
}): ReactElement {
  const change = (index: number, patch: Partial<McpVariable>): void =>
    onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));

  return (
    <div {...props(styles.variables)}>
      {rows.map((row, index) => (
        <div key={row.id} {...props(styles.variable)}>
          <Input
            variant="quiet"
            aria-label={`${noun} ${String(index + 1)} name`}
            autoComplete="off"
            spellCheck={false}
            placeholder={keyPlaceholder}
            value={row.key}
            xstyle={styles.variableKey}
            onValueChange={(key) => change(index, { key })}
          />
          <Input
            variant="quiet"
            aria-label={`${noun} ${String(index + 1)} value`}
            autoComplete="off"
            spellCheck={false}
            placeholder="Value"
            value={row.value}
            xstyle={styles.variableValue}
            onValueChange={(value) => change(index, { value })}
          />
          <Button
            size="sm"
            iconOnly
            icon="close"
            aria-label={`Remove ${noun.toLowerCase()} ${row.key === "" ? String(index + 1) : row.key}`}
            onClick={() => onChange(rows.filter((_, at) => at !== index))}
          />
        </div>
      ))}
      <Button size="sm" onClick={() => onChange([...rows, mcpVariable()])}>
        Add {noun}
      </Button>
    </div>
  );
}

export function McpServerDialog({
  connection,
  servers,
  editing,
  onClose,
}: {
  readonly connection: Connection;
  readonly servers: readonly McpServerView[];
  readonly editing: McpServerView | undefined;
  readonly onClose: () => void;
}): ReactElement {
  const [form, setForm] = useState<McpForm>(() =>
    editing === undefined ? EMPTY_MCP_FORM : mcpForm(mcpServerConfig(editing)),
  );
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string | undefined>();
  const [notRemoved, setNotRemoved] = useState<string>();
  const id = useId();
  const config = editing === undefined ? undefined : mcpServerConfig(editing);
  const problem = mcpFormProblem(
    form,
    servers.map((server) => server.name),
    editing !== undefined,
  );
  const typed = form.name.trim();
  const naming = editing !== undefined || typed === "" ? undefined : mcpNameProblem(typed);
  const update = (patch: Partial<McpForm>): void => setForm((was) => ({ ...was, ...patch }));

  const save = useMutation({
    mutationFn: async () => {
      await connection.call("mcp.add", mcpFormServer(form, config));
    },
    onSuccess: onClose,
    onError: (error) => setFailure(error.message),
  });

  const remove = useMutation({
    mutationFn: async (name: string) => {
      await connection.call("mcp.remove", { name });
    },
    onSuccess: () => {
      setRemoving(false);
      onClose();
    },
    onError: (error) => setNotRemoved(error.message),
  });

  const signOut = useMutation({
    mutationFn: async (name: string) => {
      await connection.call("mcp.logout", { name });
    },
    onSuccess: onClose,
    onError: (error) => setFailure(error.message),
  });

  const title = editing === undefined ? "Add Server" : `Edit ${editing.name}`;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <Dialog.Popup xstyle={styles.dialog} aria-busy={save.isPending}>
        <form
          noValidate
          {...props(styles.dialogBody)}
          onSubmit={(event) => {
            event.preventDefault();
            setFailure(undefined);

            if (problem === undefined && !save.isPending) save.mutate();
          }}
        >
          <Dialog.Title>{title}</Dialog.Title>
          <div {...props(styles.form)}>
            {editing === undefined && (
              <Field label="Name" htmlFor={`${id}-name`}>
                <Input
                  id={`${id}-name`}
                  variant="quiet"
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="linear"
                  value={form.name}
                  aria-invalid={naming !== undefined}
                  aria-describedby={`${id}-name-problem`}
                  onValueChange={(name) => update({ name })}
                />
                {naming !== undefined && (
                  <p id={`${id}-name-problem`} {...props(text.sm, styles.hint)}>
                    {naming}
                  </p>
                )}
              </Field>
            )}
            <Field label="Runs as" labelId={`${id}-transport`}>
              <ToggleGroup
                aria-labelledby={`${id}-transport`}
                value={[form.transport]}
                onValueChange={(value: McpTransport[]) => {
                  const [transport] = value;

                  if (transport !== undefined) update({ transport });
                }}
              >
                <Toggle value="command" size="sm">
                  Command
                </Toggle>
                <Toggle value="url" size="sm">
                  URL
                </Toggle>
              </ToggleGroup>
            </Field>
            {form.transport === "command" ? (
              <>
                <Field label="Command" htmlFor={`${id}-command`}>
                  <Input
                    id={`${id}-command`}
                    variant="quiet"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="npx -y @sentry/mcp-server"
                    value={form.commandLine}
                    onValueChange={(commandLine) => update({ commandLine })}
                  />
                </Field>
                <Field label="Environment" top>
                  <Variables
                    rows={form.env}
                    noun="Variable"
                    keyPlaceholder="NAME"
                    onChange={(env) => update({ env })}
                  />
                </Field>
              </>
            ) : (
              <>
                <Field label="URL" htmlFor={`${id}-url`}>
                  <Input
                    id={`${id}-url`}
                    variant="quiet"
                    type="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://mcp.linear.app/mcp"
                    value={form.url}
                    onValueChange={(url) => update({ url })}
                  />
                </Field>
                <Field label="Headers" top>
                  <Variables
                    rows={form.headers}
                    noun="Header"
                    keyPlaceholder="Authorization"
                    onChange={(headers) => update({ headers })}
                  />
                </Field>
              </>
            )}
            <Field label="Tools" labelId={`${id}-exposure`}>
              <ToggleGroup
                aria-labelledby={`${id}-exposure`}
                value={[form.exposure]}
                onValueChange={(value: McpForm["exposure"][]) => {
                  const [exposure] = value;

                  if (exposure !== undefined) update({ exposure });
                }}
              >
                <Toggle value="codemode" size="sm">
                  From Scripts
                </Toggle>
                <Toggle value="direct" size="sm">
                  Directly
                </Toggle>
              </ToggleGroup>
            </Field>
          </div>
          {failure !== undefined && (
            <p role="alert" {...props(text.base, intent.danger, styles.formError)}>
              {failure}
            </p>
          )}
          <div {...props(styles.footer)}>
            {editing !== undefined && (
              <Button
                tone="danger"
                onClick={() => {
                  setNotRemoved(undefined);
                  setRemoving(true);
                }}
              >
                Remove…
              </Button>
            )}
            {editing?.signed_in === true && connection.supports("mcp.logout") && (
              <Button loading={signOut.isPending} onClick={() => signOut.mutate(editing.name)}>
                Sign Out
              </Button>
            )}
            <span {...props(styles.spacer)} />
            <Dialog.Close render={<Button disabled={save.isPending}>Cancel</Button>} />
            <Button
              type="submit"
              variant="solid"
              tone="primary"
              loading={save.isPending}
              disabled={problem !== undefined}
              disabledReason={problem}
            >
              {editing === undefined ? "Add Server" : "Save"}
            </Button>
          </div>
        </form>
      </Dialog.Popup>
      {editing !== undefined && (
        <ConfirmDialog
          open={removing}
          pending={remove.isPending}
          error={notRemoved}
          title={`Remove ${editing.name}?`}
          description="Nyte stops it, and its tools leave every chat."
          confirmLabel="Remove"
          onConfirm={() => {
            setNotRemoved(undefined);
            remove.mutate(editing.name);
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </Dialog.Root>
  );
}
