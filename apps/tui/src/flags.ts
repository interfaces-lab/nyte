import { parseArgs } from "node:util";
import type { StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { MODEL_THINKING_LEVELS } from "@nyte-ai/sdk/view";
import { CliError, suggest } from "./cli/errors.ts";
import { readThinking } from "./model/dialogs.ts";
import { normalizeAddress } from "@nyte-ai/sdk/connect/node";

export type Target =
  | { readonly kind: "new" }
  | { readonly kind: "latest" }
  | { readonly kind: "chat"; readonly id: string };

export interface Flags {
  readonly target: Target;
  readonly print: boolean;
  readonly json: boolean;
  readonly queue: boolean;
  readonly help: boolean;
  readonly version: boolean;
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  readonly home?: string;
  readonly host?: string;
  readonly hostUrl?: string;
  readonly prompt: readonly string[];
}

const OPTIONS = {
  chat: { type: "string" },
  resume: { type: "boolean", short: "c" },
  print: { type: "boolean", short: "p" },
  json: { type: "boolean" },
  queue: { type: "boolean" },
  model: { type: "string" },
  thinking: { type: "string" },
  home: { type: "string" },
  host: { type: "string" },
  "host-url": { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean" },
} as const;

const SEE_OPTIONS = [{ label: "See all options", argv: ["nyte", "--help"] }] as const;

const CHAT_ID = /^chat_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

export const HELP = `Usage: nyte [options]
       nyte -p [options] <PROMPT>

Chat with agents on this machine's Nyte server

Options:
      --chat <CHAT_ID>    Open this chat
  -h, --help              Show this page
      --home <DIR>        Use the Nyte server of this home (default $NYTE_HOME, then ~/.nyte)
      --host <NAME>       Use a Nyte server this Mac paired with, by its name
      --host-url <URL>    Use the Nyte server at this address on your tailnet
      --json              With -p, print the run as JSON lines
      --model <MODEL>     Start a new chat on this model, as <PROVIDER>/<MODEL>
  -p, --print             Send one prompt, print the answer and exit
      --queue             With -p, wait for the chat's run to end instead of steering it
  -c, --resume            Open the latest chat
      --thinking <LEVEL>  Start a new chat thinking this hard: off, minimal, low,
                          medium, high, xhigh or max
      --version           Print the version

Examples:
  Open the latest chat:
    nyte --resume

  Ask one question and print the answer:
    nyte --print "What does this folder build?"

  Send a prompt to a chat from a script:
    nyte --print --chat <CHAT_ID> --json "Run the tests"

Notes:
  -p prints the answer's text on stdout and everything else on stderr. It
  exits 0 when the run completed, 1 when it failed or was stopped, and 2 when
  the run asked a question nobody can answer there.

  With --json, stdout is one JSON document per line: {"type":"text","text"}
  for each message, {"type":"tool","name","outcome"} for each tool result, and
  last {"type":"result","outcome","chat","run"}, where outcome is completed,
  failed, stopped or asked. A failure is one document on stderr:
  {"status","reason","message","next"}.

  The prompt is the arguments after the options, or stdin when there are none.
`;

function usage(message: string): never {
  throw new CliError("invalid_arguments", message, { next: SEE_OPTIONS });
}

export function parseFlags(args: readonly string[]): Flags {
  const parsed = (() => {
    try {
      return parseArgs({ args: [...args], allowPositionals: true, strict: true, options: OPTIONS });
    } catch (cause) {
      throw optionError(args, cause);
    }
  })();

  const { values, positionals } = parsed;

  if (values.chat !== undefined && values.resume === true) {
    usage("Use either --chat <CHAT_ID> or --resume.");
  }

  if (values.chat !== undefined && !CHAT_ID.test(values.chat)) {
    usage("--chat takes a chat's ID, which reads chat_ and a UUID.");
  }

  if (values.host !== undefined && values.host.trim() === "") {
    usage("--host takes the name of a server this Mac paired with.");
  }

  if (values["host-url"] !== undefined && normalizeAddress(values["host-url"]) === null) {
    usage(
      "--host-url takes the server's address on your tailnet, such as https://nyte.example.ts.net.",
    );
  }

  if (
    [values.home, values.host, values["host-url"]].filter((one) => one !== undefined).length > 1
  ) {
    usage("Use one of --home, --host and --host-url.");
  }
  const print = values.print === true;

  if (!print && (values.json === true || values.queue === true)) {
    usage("--json and --queue need --print.");
  }

  if (!print && positionals.length > 0) {
    throw new CliError("invalid_arguments", "A prompt on the command line needs --print.", {
      next: [
        {
          label: "Send the prompt and print the answer",
          argv: ["nyte", "--print", ...positionals],
        },
      ],
    });
  }

  const fresh = values.chat === undefined && values.resume !== true;

  if (!fresh && (values.model !== undefined || values.thinking !== undefined)) {
    usage("--model and --thinking start a new chat, so they can't go with --chat or --resume.");
  }
  const slash = values.model?.indexOf("/") ?? -1;

  if (values.model !== undefined && (slash < 1 || slash === values.model.length - 1)) {
    usage("--model takes a provider and a model, as in anthropic/claude-opus-5-5.");
  }
  const thinking = readThinking(values.thinking);

  if (values.thinking !== undefined && thinking === undefined) {
    usage(`--thinking takes ${MODEL_THINKING_LEVELS.join(", ")}.`);
  }

  return {
    target:
      values.chat !== undefined
        ? { kind: "chat", id: values.chat }
        : values.resume === true
          ? { kind: "latest" }
          : { kind: "new" },
    print,
    json: values.json === true,
    queue: values.queue === true,
    help: values.help === true,
    version: values.version === true,
    prompt: positionals,
    ...(values.model === undefined
      ? {}
      : { model: { provider: values.model.slice(0, slash), id: values.model.slice(slash + 1) } }),
    ...(thinking === undefined ? {} : { thinking }),
    ...(values.home === undefined ? {} : { home: values.home }),
    ...(values.host === undefined ? {} : { host: values.host }),
    ...(values["host-url"] === undefined ? {} : { hostUrl: values["host-url"] }),
  };
}

function optionError(args: readonly string[], cause: unknown): CliError {
  const loose = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: false,
    tokens: true,
    options: OPTIONS,
  });
  const names = Object.keys(OPTIONS);

  for (const token of loose.tokens) {
    if (token.kind !== "option") continue;

    if (!names.includes(token.name)) {
      const near = suggest(token.name, names);

      return new CliError(
        "unknown_option",
        `Unknown option ${token.rawName} for nyte.${near === undefined ? "" : ` Did you mean --${near}?`}`,
        { next: SEE_OPTIONS },
      );
    }
  }

  return new CliError(
    "invalid_arguments",
    cause instanceof Error ? cause.message : "Couldn't read the options.",
    { next: SEE_OPTIONS },
  );
}
