import { basename, join } from "node:path";

export interface HostAgentJob {
  readonly label: string;
  readonly program: { readonly kind: "bundle" | "path"; readonly path: string };
  readonly arguments: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
  readonly log: string | null;
}

/**
 * The login item's job. launchd starts the server bundled in Contents/Resources with the home it
 * finds from HOME (`~/.nyte`), and the server runs its engine, the `nyte-agent.cjs` beside it, on
 * the app's own Electron. The server resolves the relative `--node` from its own folder, because
 * the plist is written when the app is packaged and can't know where the app is installed.
 */
export function bundledHostAgentJob(input: {
  readonly appId: string;
  readonly executable: string;
}): HostAgentJob {
  return {
    label: `${input.appId}.go.host`,
    program: { kind: "bundle", path: "Contents/Resources/nyte-server" },
    arguments: ["server", "run", "--node", `../MacOS/${input.executable}`],
    environment: {},
    log: null,
  };
}

export function hostSocketPath(nyteHome: string): string {
  return join(nyteHome, "server", "nyte.sock");
}

export function hostServerArguments(input: {
  readonly nyteHome: string;
  readonly executable: string;
}): string[] {
  return ["server", "run", "--home", input.nyteHome, "--node", input.executable];
}

const DEVELOPMENT_HOST_VARIABLES = [
  "NYTE_DB",
  "NYTE_MODELS_URL",
  "NYTE_TRACE",
  "NYTE_DEV",
  "NYTE_SKIP_VERSION_CHECK",
] as const;

export function developmentHostAgentJob(input: {
  readonly label: string;
  readonly server: string;
  readonly executable: string;
  readonly home: string;
  readonly nyteHome: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
}): HostAgentJob {
  const forwarded = DEVELOPMENT_HOST_VARIABLES.flatMap((name) => {
    const value = input.environment[name];

    return value === undefined || value === "" ? [] : [[name, value] as const];
  });

  return {
    label: input.label,
    program: { kind: "path", path: input.server },
    arguments: hostServerArguments(input),
    environment: {
      HOME: input.home,
      NYTE_HOME: input.nyteHome,
      ...Object.fromEntries(forwarded),
    },
    log: `${input.nyteHome}/logs/host.log`,
  };
}

export function hostAgentPlist(job: HostAgentJob): string {
  const argv0 = job.program.kind === "bundle" ? basename(job.program.path) : job.program.path;
  const environment = Object.entries(job.environment);

  const entries = [
    key("Label", text(job.label)),
    key(job.program.kind === "bundle" ? "BundleProgram" : "Program", text(job.program.path)),
    key(
      "ProgramArguments",
      `<array>${[argv0, ...job.arguments].map((argument) => text(argument)).join("")}</array>`,
    ),
    ...(environment.length === 0
      ? []
      : [
          key(
            "EnvironmentVariables",
            `<dict>${environment.map(([name, value]) => key(name, text(value))).join("")}</dict>`,
          ),
        ]),
    ...(job.log === null
      ? []
      : [key("StandardOutPath", text(job.log)), key("StandardErrorPath", text(job.log))]),
    key("KeepAlive", `<dict>${key("SuccessfulExit", "<false/>")}</dict>`),
    key("RunAtLoad", "<true/>"),
    key("ProcessType", text("Interactive")),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${entries.join("")}</dict></plist>
`;
}

function key(name: string, value: string): string {
  return `<key>${escape(name)}</key>${value}`;
}

function text(value: string): string {
  return `<string>${escape(value)}</string>`;
}

function escape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
