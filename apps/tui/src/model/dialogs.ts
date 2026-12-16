import type {
  ChatsNode,
  ChatsRow,
  IdChat,
  ModelsKind,
  ModelsView,
  SettingsSetting,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import {
  basename,
  chatModelChoice,
  MODE_LABELS,
  MODEL_THINKING_LEVELS,
  runsOwnLoop,
  sessionModel,
  settingValue,
  taskStateForChat,
  thinkingLevelsFor,
  toModelCatalog,
} from "@nyte-ai/sdk/view";
import { liveRun, userTurns } from "./chat.ts";
import type { ChatView } from "./chat.ts";
import type { Dialog, ListPurpose, PromptPurpose, State, Tone } from "./state.ts";
import { chatFolder, waitingOn } from "./state.ts";

export interface Item {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly tone?: Tone;
  /** The label in coloured pieces, kept as they are when the row is chosen. */
  readonly parts?: readonly { readonly text: string; readonly tone: Tone }[];
}

export interface DialogFrame {
  readonly title: string;
  readonly status: string | null;
  readonly hint: string;
}

type List = Extract<Dialog, { readonly kind: "list" }>;

/** The chat list's last item, which reads the page of chats after the ones listed. */
export const OLDER_CHATS = "older";

const COMMANDS: readonly (Item & { readonly when?: (state: State) => boolean })[] = [
  { id: "new", label: "New chat", detail: "in this folder" },
  { id: "chats", label: "Switch chat", detail: "ctrl+r" },
  { id: "rename", label: "Rename this chat", when: (state) => state.chat.created },
  { id: "models", label: "Choose the model for new chats" },
  { id: "thinking", label: "Choose how hard the model thinks" },
  { id: "settings", label: "Settings" },
  { id: "accounts", label: "Sign in to a provider, switch account, or switch an agent on or off" },
  { id: "refresh-models", label: "Download the model catalog again" },
  { id: "messages", label: "Edit a message", when: (state) => state.chat.created },
  { id: "tree", label: "Switch branch", detail: "esc esc", when: (state) => state.chat.created },
  {
    id: "fork",
    label: "Fork from a message",
    detail: "a new chat from before it",
    when: (state) => state.chat.created,
  },
  {
    id: "clone",
    label: "Clone this chat",
    detail: "a new chat with the same messages",
    when: (state) => state.chat.created,
  },
  {
    id: "compact",
    label: "Compact the chat",
    detail: "summarize it to free up context",
    when: (state) => state.chat.created && liveRun(state.chat.view) === null,
  },
  {
    id: "earlier",
    label: "Read the earlier turns",
    detail: "ctrl+home",
    when: (state) => (state.chat.view?.earlier ?? null) !== null,
  },
  {
    id: "question",
    label: "Answer the question",
    detail: "the run is waiting",
    when: (state) => state.later !== null && waitingOn(state)?.id === state.later,
  },
  {
    id: "stop",
    label: "Stop the run",
    detail: "esc",
    when: (state) => liveRun(state.chat.view) !== null,
  },
  {
    id: "inbox",
    label: "Waiting messages",
    detail: "ctrl+q",
    when: (state) => (state.chat.view?.waiting ?? 0) > 0,
  },
  {
    id: "deliver",
    label: "Deliver the waiting messages",
    when: (state) => state.chat.view?.info.held === true,
  },
  {
    id: "changes",
    label: "Review what the run changed",
    when: (state) => latestRunWithChanges(state.chat.view) !== null,
  },
  { id: "git", label: "Git: status, stage, commit, push" },
  { id: "search", label: "Search the folder's files" },
  { id: "remote", label: "Remote access over Tailscale", when: (state) => state.host === null },
  { id: "tools", label: "Expand or collapse tool output", detail: "ctrl+o" },
  { id: "copy", label: "Copy the last reply" },
  { id: "editor", label: "Write the message in your editor", detail: "ctrl+g" },
  { id: "help", label: "Keys" },
  { id: "quit", label: "Quit", detail: "ctrl+c" },
];

/** Whether the command palette offers `id` now. */
export function offered(state: State, id: string): boolean {
  const command = COMMANDS.find((candidate) => candidate.id === id);

  return command !== undefined && (command.when?.(state) ?? true);
}

function latestRunWithChanges(view: ChatView | null) {
  if (view === null) return null;
  const onPath = new Set(view.turns.map((turn) => turn.run));

  return (
    [...view.runs.values()]
      .filter((run) => onPath.has(run.id) && run.changes !== undefined && run.partial !== true)
      .toSorted((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] ?? null
  );
}

function firstLine(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";

  return line === "" ? "(empty)" : line;
}

function chatItem(row: ChatsRow, state: State, blocked: ReadonlySet<IdChat>): Item {
  const task = taskStateForChat(row, blocked);
  const waiting = row.waiting ?? 0;

  const detail = [
    row.id === state.chat.id ? "open here" : null,
    task === "waiting"
      ? "asking"
      : task === "retrying"
        ? "retrying"
        : task === "working"
          ? (row.status ?? "working")
          : task === "failed"
            ? "failed"
            : null,
    waiting > 0 ? `${String(waiting)} waiting` : null,
    row.folder === undefined ? null : basename(row.folder),
  ].filter((part) => part !== null);

  return {
    id: row.id,
    label: `${row.parent === undefined ? "" : "↳ "}${row.title === "" ? "New chat" : row.title}`,
    detail: detail.join(" · "),
    tone:
      row.id === state.chat.id
        ? "accent"
        : task === "waiting"
          ? "warning"
          : task === "working" || task === "retrying"
            ? "running"
            : task === "failed"
              ? "error"
              : "foreground",
  };
}

type Tree = Extract<ListPurpose, { readonly kind: "tree" }>;

interface Place {
  readonly indent: number;
  readonly branched: boolean;
  readonly connector: boolean;
  readonly last: boolean;
  readonly gutters: readonly { readonly position: number; readonly show: boolean }[];
  readonly root: boolean;
  readonly siblings: number;
}

function treeItems({ tree, mine, folded }: Tree): readonly Item[] {
  if (tree === null) return [];
  const byId = new Map(tree.nodes.map((node) => [node.id, node]));
  const shown = new Set(
    tree.nodes.filter((node) => !mine || node.role === "user").map((node) => node.id),
  );
  const children = new Map<string, ChatsNode[]>();

  for (const node of tree.nodes) {
    if (!shown.has(node.id)) continue;
    let parent = node.parent;

    while (parent !== undefined && !shown.has(parent)) parent = byId.get(parent)?.parent;
    children.set(parent ?? "", [...(children.get(parent ?? "") ?? []), node]);
  }

  const below = (id: string): ChatsNode[] =>
    (children.get(id) ?? []).toSorted(
      (a, b) => Number(b.on_path === true) - Number(a.on_path === true),
    );
  const roots = below("");
  const many = roots.length > 1;
  const items: Item[] = [];

  const walk = (node: ChatsNode, at: Place): void => {
    const shut = folded.has(node.id);
    const next = shut ? [] : below(node.id);
    const display = many ? Math.max(0, at.indent - 1) : at.indent;
    const drawn = at.connector && !(at.root && many);
    const fold = shut ? "⊞" : next.length > 0 && (at.root || at.siblings > 1) ? "⊟" : "─";
    let prefix = "";

    for (let level = 0; level < display; level += 1) {
      const gutter = at.gutters.find((one) => one.position === level);

      prefix +=
        gutter !== undefined
          ? `${gutter.show ? "│" : " "}  `
          : drawn && level === display - 1
            ? `${at.last ? "└" : "├"}${fold} `
            : "   ";
    }

    const role =
      node.role === "user"
        ? { text: "user: ", tone: "accent" as const }
        : node.role === "assistant"
          ? { text: "assistant: ", tone: "ok" as const }
          : null;
    const parts = [
      { text: prefix, tone: "dim" as const },
      {
        text: `${shut && !drawn ? "⊞ " : ""}${node.on_path === true ? "• " : ""}`,
        tone: "accent" as const,
      },
      ...(role === null ? [] : [role]),
      {
        text: node.label.replaceAll(/\s+/gu, " ").trim(),
        tone: role === null ? ("dim" as const) : ("foreground" as const),
      },
    ];

    items.push({ id: node.id, label: parts.map((part) => part.text).join(""), parts });

    const indent = next.length > 1 || (at.branched && at.indent > 0) ? at.indent + 1 : at.indent;
    const gutters = drawn
      ? [...at.gutters, { position: Math.max(0, display - 1), show: !at.last }]
      : at.gutters;

    next.forEach((child, index) =>
      walk(child, {
        indent,
        branched: next.length > 1,
        connector: next.length > 1,
        last: index === next.length - 1,
        gutters,
        root: false,
        siblings: next.length,
      }),
    );
  };

  roots.forEach((root, index) =>
    walk(root, {
      indent: many ? 1 : 0,
      branched: many,
      connector: many,
      last: index === roots.length - 1,
      gutters: [],
      root: true,
      siblings: roots.length,
    }),
  );

  return items;
}

function remoteItems(state: State): readonly Item[] {
  const remote = state.remote;

  if (remote === null) return [];

  return [
    ...(remote.auth_url === undefined
      ? []
      : [
          { id: "open", label: "Open the Tailscale sign-in page", tone: "warning" as const },
          { id: "copy-link", label: "Copy the sign-in link" },
        ]),
    ...(remote.address === undefined
      ? []
      : [
          { id: "pair", label: "Pair a device", detail: "show a code to scan" },
          { id: "copy", label: `Copy ${remote.address}` },
          {
            id: "devices",
            label: "Paired devices",
            detail: `${String(state.paired.length)} paired`,
          },
        ]),
    ...(remote.enabled
      ? [
          { id: "disable", label: "Turn remote access off" },
          { id: "logout", label: "Sign this server out of Tailscale" },
        ]
      : [{ id: "enable", label: "Turn remote access on" }]),
    { id: "hostname", label: "Turn it on under another device name" },
  ];
}

export function readModelKey(key: string): StoreModel {
  const slash = key.indexOf("/");

  return { provider: key.slice(0, slash), id: key.slice(slash + 1) };
}

function kindLabel(kind: ModelsKind | undefined): string | null {
  return kind === "harness" ? "harness" : kind === "acp" ? "ACP agent" : null;
}

function modelKey(model: StoreModel | undefined): string | undefined {
  return model === undefined ? undefined : `${model.provider}/${model.id}`;
}

function modelItems(state: State): readonly Item[] {
  const view = state.models;

  if (view === null) return [];
  const catalog = toModelCatalog(view);
  const providers = new Map(catalog.providers.map((provider) => [provider.id, provider]));
  const chosenKey = modelKey(
    chatModelChoice(view.default, { model: state.model ?? undefined }).model,
  );
  const defaultKey = modelKey(view.default.model);

  return catalog.models
    .filter((option) => !catalog.disabled.includes(option.provider) && option.listing !== "hidden")
    .flatMap((option) => {
      const provider = providers.get(option.provider);
      const starred = option.listing === "favorite";
      const configured = provider?.configured === true;
      const rows = [
        { ref: option.info.ref, name: option.name },
        ...option.info.variants.map((variant) => ({
          ref: variant.ref,
          name: [option.name, ...variant.modes.map((mode) => MODE_LABELS[mode])].join(" "),
        })),
      ];

      return rows.map(({ ref, name }) => {
        const id = `${ref.provider}/${ref.id}`;
        const item: Item = {
          id,
          label: `${starred ? "★ " : ""}${name}`,
          detail: [
            provider?.name ?? option.provider,
            kindLabel(option.kind),
            defaultKey === id ? "the default" : null,
            configured ? null : "not signed in",
            option.status ?? null,
          ]
            .filter((part) => part !== null)
            .join(" · "),
          tone: chosenKey === id ? "accent" : "foreground",
        };

        return { rank: starred ? 0 : configured ? 1 : 2, item };
      });
    })
    .toSorted((a, b) => a.rank - b.rank)
    .map((row) => row.item);
}

function thinkingItems(state: State): readonly Item[] {
  const view = state.models;

  if (view === null) return [];
  const catalog = toModelCatalog(view);
  const choice = chatModelChoice(view.default, {
    model: state.model ?? undefined,
    thinking: state.thinking ?? undefined,
  });
  const { option } = sessionModel(catalog, choice);
  const levels = option === undefined ? [] : thinkingLevelsFor(option);

  if (levels.length <= 1) return [];

  return levels.map((name): Item => ({
    id: name,
    label: name,
    tone: name === choice.thinking ? "accent" : "foreground",
  }));
}

function settingChoices(
  setting: SettingsSetting,
): readonly { readonly id: string; readonly label: string; readonly chosen: boolean }[] {
  const now = settingValue(setting);
  const values =
    setting.type === "switch"
      ? [
          { value: true, title: "on" },
          { value: false, title: "off" },
        ]
      : (setting.choices ?? []);

  return values.map((choice) => ({
    id: JSON.stringify(choice.value),
    label: choice.title,
    chosen: choice.value === now,
  }));
}

function providerItems(state: State, id: string): readonly Item[] {
  const provider = state.models?.providers.find((candidate) => candidate.id === id);

  if (provider === undefined) return [];
  const off = state.models?.disabled.includes(provider.id) === true;

  return [
    ...(runsOwnLoop(provider.kind)
      ? [
          {
            id: off ? "switch:on" : "switch:off",
            label: `Switch ${provider.name} ${off ? "on" : "off"}`,
            detail: off ? "its models are left out of the list" : "its models are in the list",
          },
        ]
      : []),
    ...provider.sign_in.map((method) => ({
      id: `login:${method.method}`,
      label: `Sign in with ${method.name}`,
      detail: method.subscription === true ? "uses your subscription" : "",
    })),
    ...provider.accounts.flatMap((account): Item[] =>
      runsOwnLoop(provider.kind)
        ? [{ id: `remove:${account.id}`, label: `Sign out of ${account.label}` }]
        : [
            {
              id: `select:${account.id}`,
              label: `Use ${account.label}`,
              detail: account.active === true ? "in use" : "",
              tone: account.active === true ? "accent" : "foreground",
            },
            { id: `rename:${account.id}`, label: `Rename ${account.label}` },
            { id: `remove:${account.id}`, label: `Sign out of ${account.label}` },
          ],
    ),
  ];
}

function formatProviderLimits(state: State, id: string): string | null {
  const found = state.models?.providers.find((candidate) => candidate.id === id)?.limits;

  if (found === undefined) return null;

  return [
    found.plan ?? null,
    ...found.windows.map(
      (window) => `${window.label} ${String(Math.round(window.used_percent))}% used`,
    ),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function catalogStatus(catalog: ModelsView | null): string | null {
  if (catalog === null) return "Reading the models…";

  const lines = [
    catalog.connected
      ? null
      : catalog.providers.length === 0
        ? "The server's engine hasn't published any models or providers yet."
        : "No engine is connected; this is what the last one published.",
    ...(catalog.problems ?? []).map((problem) =>
      problem.provider === undefined ? problem.message : `${problem.provider}: ${problem.message}`,
    ),
  ].filter((line) => line !== null);

  return lines.length === 0 ? null : lines.join("\n");
}

function purposeItems(state: State, purpose: ListPurpose): readonly Item[] {
  const view = state.chat.view;

  switch (purpose.kind) {
    case "commands":
      return COMMANDS.filter((command) => command.when?.(state) ?? true);
    case "chats": {
      const blocked = new Set(
        state.activity.flatMap((record) =>
          record.state === "blocked" && record.chat !== undefined ? [record.chat] : [],
        ),
      );

      return state.chats.map((row) => chatItem(row, state, blocked));
    }
    case "tree":
      return treeItems(purpose);
    case "messages":
      return userTurns(view).map((turn) => ({ id: turn.id, label: firstLine(turn.text ?? "") }));
    case "inbox":
      return (view?.inbox ?? []).map((item) => ({
        id: item.id,
        label: firstLine(item.text),
        detail:
          item.delivery === "steer" ? "joins the run at its next step" : "waits for the run to end",
      }));
    case "remote":
      return remoteItems(state);
    case "models":
      return modelItems(state);
    case "thinking":
      return thinkingItems(state);
    case "settings":
      return state.settings
        .filter((setting) => setting.type === "choice" || setting.type === "switch")
        .map((setting) => ({
          id: setting.id,
          label:
            setting.section === undefined ? setting.title : `${setting.section} · ${setting.title}`,
          detail: settingChoices(setting).find((choice) => choice.chosen)?.label ?? "",
        }));
    case "setting": {
      const setting = state.settings.find((candidate) => candidate.id === purpose.id);

      return setting === undefined
        ? []
        : settingChoices(setting).map((choice) => ({
            id: choice.id,
            label: choice.label,
            tone: choice.chosen ? "accent" : "foreground",
          }));
    }
    case "accounts":
      return (state.models?.providers ?? [])
        .filter(
          (provider) =>
            provider.sign_in.length > 0 ||
            provider.accounts.length > 0 ||
            runsOwnLoop(provider.kind),
        )
        .toSorted((a, b) => b.accounts.length - a.accounts.length)
        .map((provider): Item => {
          const off = state.models?.disabled.includes(provider.id) === true;

          return {
            id: provider.id,
            label: provider.name,
            detail: [
              kindLabel(provider.kind),
              off ? "off" : null,
              provider.accounts.length > 0
                ? provider.accounts
                    .map(
                      (account) => `${account.label}${account.active === true ? " (in use)" : ""}`,
                    )
                    .join(", ")
                : provider.sign_in.length > 0
                  ? "not signed in"
                  : null,
            ]
              .filter((part) => part !== null)
              .join(" · "),
            tone: provider.configured && !off ? "foreground" : "dim",
          };
        });
    case "provider":
      return providerItems(state, purpose.provider);
    case "git":
      return [...(state.git?.files.values() ?? [])]
        .toSorted((a, b) => (a.path < b.path ? -1 : 1))
        .map((file) => ({
          id: file.path,
          label: `${file.index === undefined ? " " : "●"} ${file.path}`,
          detail: file.conflict === undefined ? file.status : "conflicted",
          tone: file.conflict === undefined ? ("foreground" as const) : ("error" as const),
        }));
    case "refs":
      return (purpose.branches ?? []).map((name) => ({
        id: name,
        label: name,
        tone: name === purpose.current ? ("accent" as const) : ("foreground" as const),
      }));
    case "search":
      return purpose.matches.map((match) => ({
        id: `${match.path}:${String(match.line)}`,
        label: `${match.path}:${String(match.line)}`,
        detail: match.text.trim(),
      }));
    case "changes":
      return (purpose.files ?? []).map((file) => ({
        id: file.path,
        label: file.path,
        detail: file.binary === true ? "binary" : `+${String(file.added)} −${String(file.removed)}`,
      }));
    case "devices":
      return state.paired.map((device) => ({
        id: device.key,
        label: device.name,
        detail: [
          device.login,
          device.connected > 0 ? "connected now" : `paired ${device.paired_at.slice(0, 10)}`,
        ]
          .filter((part) => part !== undefined)
          .join(" · "),
      }));
    default: {
      const _exhaustive: never = purpose;

      return _exhaustive;
    }
  }
}

/** The rows a list dialog shows: its purpose's items, narrowed by what was typed. */
export function dialogItems(state: State, dialog: List): readonly Item[] {
  const items = purposeItems(state, dialog.purpose);
  const words = (dialog.filter ?? "").toLowerCase().split(/\s+/u).filter(Boolean);

  const loadOlderItem: readonly Item[] =
    dialog.purpose.kind === "chats" && state.chatsMore
      ? [{ id: OLDER_CHATS, label: "Load older chats", tone: "dim" }]
      : [];

  if (words.length === 0 || dialog.purpose.kind === "search") return [...items, ...loadOlderItem];

  return [
    ...items.filter((item) => {
      const text = `${item.label} ${item.detail ?? ""}`.toLowerCase();

      return words.every((word) => text.includes(word));
    }),
    ...loadOlderItem,
  ];
}

function gitStatus(state: State): string {
  const repository = state.git?.repository;

  if (repository === undefined || repository === null) {
    return "This folder is in no git repository.";
  }
  const upstream = repository.upstream;

  return [
    repository.branch ?? `detached at ${(repository.head ?? "").slice(0, 7)}`,
    upstream === undefined
      ? "no upstream"
      : `↑${String(upstream.ahead)} ↓${String(upstream.behind)} ${upstream.name}`,
    repository.operation ?? null,
    state.git?.files.size === 0 ? "clean" : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

function remoteStatus(state: State): string {
  const remote = state.remote;

  if (remote === null) return "Reading the server's Tailscale device…";

  return [
    remote.state.replace("_", " "),
    remote.address ?? remote.hostname,
    remote.login_name === undefined ? null : `for ${remote.login_name}`,
    remote.https === "available" ? null : `https ${remote.https}`,
    remote.error ?? null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

const PROMPTS: Readonly<
  Record<Exclude<PromptPurpose["kind"], "secret" | "pair-link">, DialogFrame>
> = {
  rename: { title: "Rename this chat", status: null, hint: "enter rename · esc cancel" },
  search: { title: "Search the folder's files", status: null, hint: "enter search · esc cancel" },
  commit: { title: "Commit what is staged", status: null, hint: "enter commit · esc back" },
  branch: {
    title: "Create a branch and switch to it",
    status: null,
    hint: "enter create · esc back",
  },
  "account-label": { title: "Rename the account", status: null, hint: "enter rename · esc back" },
  hostname: {
    title: "Name this server's device on your tailnet",
    status: null,
    hint: "enter turn on · esc back",
  },
};

function joiningFrame(dialog: Extract<Dialog, { readonly kind: "joining" }>): DialogFrame {
  const host = dialog.host ?? "the server";

  return {
    title: `Pair with ${host}`,
    status:
      dialog.code === null
        ? `Connecting to ${host}…`
        : `This Mac shows ${dialog.code.slice(0, 3)} ${dialog.code.slice(3)}. Confirm it on ${host}, and only if ${host} shows the same.`,
    hint: "esc cancel",
  };
}

export function dialogFrame(state: State, dialog: Dialog): DialogFrame {
  if (dialog.kind === "text") {
    return { title: dialog.title, status: null, hint: "↑↓ scroll · esc back" };
  }

  if (dialog.kind === "joining") return joiningFrame(dialog);

  if (dialog.kind === "prompt") {
    const { purpose } = dialog;

    if (purpose.kind === "pair-link") {
      const host = state.host ?? "The server";
      const ask = `${host} only works with devices paired with it. On ${host}, copy a pairing link and paste it here: in Nyte, ctrl+k › Remote access › Pair a device, then c; with only the server running, nyte server pair.`;

      return {
        title: "Pair this Mac",
        status: purpose.error === null ? ask : `${purpose.error}\n\n${ask}`,
        hint: "enter pair · esc quit",
      };
    }

    if (purpose.kind !== "secret") return PROMPTS[purpose.kind];
    const record = state.activity.find((candidate) => candidate.id === purpose.record);
    const title = record?.title ?? "";
    const msg = record?.msg ?? "";

    return {
      title: title === "" ? "A secret" : title,
      status: msg === "" ? null : msg,
      hint: "enter send · esc later",
    };
  }

  if (dialog.kind === "login") return loginFrame(dialog);

  if (dialog.kind === "pair") return pairFrame(dialog);
  const { purpose } = dialog;

  switch (purpose.kind) {
    case "commands":
      return { title: "Commands", status: null, hint: "type to filter · enter run · esc close" };
    case "chats":
      return { title: "Chats", status: null, hint: "type to filter · enter open · esc close" };
    case "tree":
      return {
        title: purpose.mine ? "Branches [user]" : "Branches",
        status: purpose.tree === null ? "Reading the branches…" : null,
        hint: "↑/↓ move · ←/→ fold · ctrl+u user · enter go there · esc close",
      };
    case "messages":
      return purpose.action === "edit"
        ? { title: "Edit a message", status: null, hint: "enter edit · esc close" }
        : {
            title: "Fork from a message",
            status:
              "A new chat starts from the chat as it was before the message, with the message to send again.",
            hint: "enter fork · esc close",
          };
    case "inbox":
      return {
        title: "Waiting messages",
        status: state.chat.view?.info.held === true ? "Held since the run was stopped." : null,
        hint: `x remove${state.chat.view?.info.held === true ? " · d deliver" : ""} · esc close`,
      };
    case "remote":
      return { title: "Remote access", status: remoteStatus(state), hint: "enter run · esc close" };
    case "devices":
      return {
        title: "Paired devices",
        status:
          state.paired.length === 0
            ? "No devices are paired."
            : "Each can use this server until you remove it.",
        hint: "enter remove · esc back",
      };
    case "models":
      return {
        title: "Model for new chats",
        status: catalogStatus(state.models),
        hint: "enter choose · ctrl+d make it the default · ctrl+s star · ctrl+x hide · esc close",
      };
    case "thinking":
      return {
        title: "How hard the model thinks, for new chats",
        status:
          state.models === null
            ? "Reading the models…"
            : thinkingItems(state).length === 0
              ? "The model in effect has no thinking levels."
              : null,
        hint: "enter choose · ctrl+d make it the default · esc close",
      };
    case "settings":
      return {
        title: "Settings",
        status: state.settings.length === 0 ? "Reading the settings…" : null,
        hint: "type to filter · enter change · esc close",
      };
    case "setting": {
      const setting = state.settings.find((candidate) => candidate.id === purpose.id);

      return {
        title: setting?.title ?? "Setting",
        status: setting?.description ?? null,
        hint: "enter choose · esc close",
      };
    }
    case "accounts":
      return {
        title: "Providers, agents and accounts",
        status: catalogStatus(state.models),
        hint: "type to filter · enter open · esc close",
      };
    case "provider":
      return {
        title:
          state.models?.providers.find((provider) => provider.id === purpose.provider)?.name ??
          purpose.provider,
        status:
          state.models === null
            ? "Reading the models…"
            : formatProviderLimits(state, purpose.provider),
        hint: "enter run · esc back",
      };
    case "git":
      return {
        title: `Git · ${basename(purpose.folder)}`,
        status: gitStatus(state),
        hint: "space stage/unstage · a stage all · d diff · c commit · p push · b branch · o checkout · esc",
      };
    case "refs":
      return {
        title: "Switch to a branch",
        status: purpose.branches === null ? "Reading the branches…" : null,
        hint: "type to filter · enter switch · esc back",
      };
    case "search":
      return {
        title: `Search: ${purpose.query}`,
        status: purpose.searching
          ? "Searching…"
          : purpose.matches.length === 0
            ? "No matches."
            : null,
        hint: "enter put the place in your message · esc close",
      };
    case "changes":
      return {
        title: "What the run changed",
        status:
          purpose.files === null
            ? "Reading the changes…"
            : purpose.files.length === 0
              ? "The run left nothing changed."
              : null,
        hint: "enter diff · esc close",
      };
    default: {
      const _exhaustive: never = purpose;

      return _exhaustive;
    }
  }
}

function pairFrame(dialog: Extract<Dialog, { readonly kind: "pair" }>): DialogFrame {
  const title = "Pair a device";
  const pendingRequest = dialog.requests[0];

  if (dialog.ended) {
    return { title, status: "The code expired, or another device was paired.", hint: "esc close" };
  }

  if (dialog.qr === null) return { title, status: "Making a pairing code…", hint: "esc cancel" };

  if (pendingRequest === undefined) {
    return {
      title,
      status: "Scan it with Nyte on the device. It works for five minutes, for one device.",
      hint:
        dialog.link === null ? "esc withdraw the code" : "c copy the link · esc withdraw the code",
    };
  }

  const who =
    pendingRequest.login === undefined
      ? pendingRequest.name
      : `${pendingRequest.name} (${pendingRequest.login})`;

  return {
    title,
    status: `${who} asks to pair, showing ${pendingRequest.code.slice(0, 3)} ${pendingRequest.code.slice(3)}. Pair it only if your device shows the same.`,
    hint: "enter pair · n turn away · esc withdraw the code",
  };
}

function loginFrame(dialog: Extract<Dialog, { readonly kind: "login" }>): DialogFrame {
  const title = `Sign in to ${dialog.provider}`;
  const step = dialog.step;

  switch (step?.type) {
    case "open":
      return {
        title,
        status: [step.message, step.url, step.code === undefined ? null : `Code: ${step.code}`]
          .filter((part) => part !== null && part !== undefined)
          .join("\n"),
        hint: "enter open the page · c copy the link · esc cancel the sign-in",
      };
    case "paste": {
      const status = [
        dialog.url ?? null,
        dialog.code === undefined ? null : `Code: ${dialog.code}`,
        step.message ?? null,
      ]
        .filter((part) => part !== null)
        .join("\n");

      return {
        title,
        status: status === "" ? null : status,
        hint: "enter send · esc cancel the sign-in",
      };
    }
    case "choose":
      return { title, status: step.message ?? null, hint: "enter choose · esc cancel the sign-in" };
    default:
      return {
        title,
        status:
          step?.message ?? (step === null ? "Starting the sign-in…" : "Waiting for the provider…"),
        hint: "esc cancel the sign-in",
      };
  }
}

const FILTERABLE_LISTS: ReadonlySet<ListPurpose["kind"]> = new Set([
  "commands",
  "chats",
  "tree",
  "messages",
  "models",
  "accounts",
  "settings",
  "devices",
  "search",
  "refs",
]);

export function listDialog(purpose: ListPurpose): List {
  return {
    kind: "list",
    purpose,
    filter: FILTERABLE_LISTS.has(purpose.kind) ? "" : null,
    selected: 0,
  };
}

export function changesDialog(state: State): List | null {
  const run = latestRunWithChanges(state.chat.view);
  const changes = run?.changes;

  if (run === null || changes?.before === undefined || changes.after === undefined) return null;

  return listDialog({
    kind: "changes",
    run: run.id,
    folder: chatFolder(state),
    old: changes.before,
    new: changes.after,
    files: null,
  });
}

/** The latest answer on the transcript, which may be only the start of its text. */
export function lastReply(view: ChatView | null) {
  return view?.turns.findLast((turn) => (turn.answer?.text.trim() ?? "") !== "")?.answer ?? null;
}

export function readThinking(name: string | undefined): StoreThinking | undefined {
  return MODEL_THINKING_LEVELS.find((level) => level === name);
}
