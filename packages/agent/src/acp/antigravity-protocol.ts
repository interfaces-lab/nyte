import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import type {
  ActivityAction,
  ChatsEntry,
  ChatsOutcome,
  ResourcesInstructions,
} from "@nyte-ai/sdk/server";
import type { Turn } from "../turn.ts";
import { ANTIGRAVITY_STEER_VERSION, versionAtLeast } from "./antigravity-install.ts";
import { readNumber, readRecord, readString } from "./protocol.ts";
import type {
  AcpContentBlock,
  AcpElicitationCreateRequest,
  AcpElicitationCreateResponse,
  AcpInitializeResult,
  AcpPermissionOption,
  AcpPermissionRequest,
  AcpPermissionResponse,
  AcpPromptCapabilities,
} from "./protocol.ts";

const TOOL_TEXT_LIMIT = 8000;
const TOOL_TEXT_TRUNCATED = "[Earlier output truncated]\n\n";
const COMMAND_LINE_TRUNCATED = "\n\n[Command truncated]";
const WARNING_TEXT_LIMIT = 512;
const SECURITY_WARNING_META_KEY = "agy.security.warning";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_ATTACHMENT_BYTES = 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 50 * 1024 * 1024;

const IMAGE_MIME_TYPES = new Set(["image/bmp", "image/jpeg", "image/png", "image/webp"]);
const AUDIO_MIME_TYPES = new Set([
  "audio/aac",
  "audio/flac",
  "audio/mp3",
  "audio/mpeg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
]);
const TEXT_MIME_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "application/javascript",
  "application/typescript",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/x-sh",
]);
const TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".mdx",
  ".json",
  ".jsonl",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".csv",
  ".tsv",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".html",
  ".css",
  ".scss",
  ".less",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".kt",
  ".swift",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".hpp",
  ".cs",
  ".rb",
  ".php",
  ".sh",
  ".bash",
  ".zsh",
  ".sql",
  ".graphql",
  ".svelte",
  ".vue",
  ".log",
  ".diff",
  ".patch",
  ".ini",
  ".conf",
]);

const SCHEDULE_TITLES = new Set(["Run schedule", "Running schedule"]);

/** Detaches a sliced string from a larger V8 parent string so GC can reclaim the original. */
export function detachString(text: string): string {
  return Buffer.from(text, "utf16le").toString("utf16le");
}

export function boundTail(text: string, limit = TOOL_TEXT_LIMIT): string {
  if (text.length <= limit) return text;
  const tail = text.slice(-limit).replace(/^[\uDC00-\uDFFF]/u, "");
  return detachString(`${TOOL_TEXT_TRUNCATED}${tail}`);
}

export function boundHead(text: string, limit = TOOL_TEXT_LIMIT): string {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "");
  return detachString(`${head}${COMMAND_LINE_TRUNCATED}`);
}

export function antigravitySteersWithPrompt(init: AcpInitializeResult): boolean {
  return versionAtLeast(init.agentInfo?.version, ANTIGRAVITY_STEER_VERSION);
}

export function antigravityAppendsSystemPrompt(init: AcpInitializeResult): boolean {
  const meta = init.agentCapabilities?._meta;
  const agy = readRecord(meta?.antigravity);
  const sp = readRecord(agy?.systemPrompt);
  return sp?.append === true;
}

export function antigravitySessionMeta(
  init: AcpInitializeResult,
  systemPromptAppend: string | undefined,
): Record<string, unknown> | undefined {
  if (!systemPromptAppend || !antigravityAppendsSystemPrompt(init)) return undefined;
  return { antigravity: { systemPrompt: { append: systemPromptAppend } } };
}

export function buildAntigravitySystemPromptAppend(
  instructions: ResourcesInstructions | undefined,
  folder: string | undefined,
): string | undefined {
  const blocks: string[] = [];

  if (instructions?.system !== undefined && instructions.system.trim().length > 0) {
    blocks.push(instructions.system.trim());
  } else if (instructions?.sections !== undefined && instructions.sections.length > 0) {
    const sorted = [...instructions.sections].sort((a, b) => a.order - b.order);
    for (const section of sorted) {
      if (section.text.trim().length === 0) continue;
      const tag = `${String(section.order).padStart(4, "0")}-${section.id}`;
      blocks.push(`<${tag}>\n${section.text.trim()}\n</${tag}>`);
    }
  }

  if (instructions?.append !== undefined && instructions.append.trim().length > 0) {
    blocks.push(instructions.append.trim());
  }

  if (folder !== undefined && folder.length > 0) {
    blocks.push(`<workspace-root>\nThe workspace root is ${folder}.\n</workspace-root>`);
  }

  return blocks.length > 0 ? blocks.join("\n\n") : undefined;
}

export interface NormalizedToolCall {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly kind?: string;
  readonly status: "pending" | "in_progress" | "completed" | "failed";
  readonly input: Record<string, unknown>;
  readonly outputText?: string;
  readonly isDaemon?: boolean;
}

function extractContentText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const itemRaw of content) {
    const item = readRecord(itemRaw);
    if (item === undefined) continue;
    const nested = readRecord(item.content);
    if (item.type === "content" && nested !== undefined) {
      const text = readString(nested.text);
      if (text) parts.push(text);
    } else if (item.type === "text") {
      const text = readString(item.text);
      if (text) parts.push(text);
    } else if (item.type === "diff") {
      const filePath = readString(item.path);
      if (filePath) parts.push(`Edited ${filePath}`);
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function firstString(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): string | undefined {
  if (record === undefined) return undefined;
  for (const key of keys) {
    const value = readString(record[key]);
    if (value !== undefined && value.length > 0) return value;
  }
  return undefined;
}

function firstNumber(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): number | undefined {
  if (record === undefined) return undefined;
  for (const key of keys) {
    const value = readNumber(record[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function normalizeStatus(
  rawStatus: string | undefined,
  exitCode: number | undefined,
): NormalizedToolCall["status"] {
  if (rawStatus === "failed" || rawStatus === "error") return "failed";
  if (rawStatus === "completed") {
    return exitCode !== undefined && exitCode !== 0 ? "failed" : "completed";
  }
  if (rawStatus === "in_progress") return "in_progress";
  return "pending";
}

function inferToolName(
  title: string,
  kind: string | undefined,
  rawInput: Record<string, unknown> | undefined,
): string {
  const lowerTitle = title.toLowerCase();
  if (title === "Run update_steps" || title === "Running update_steps") return "update_steps";
  if (lowerTitle.includes("invoke_subagent") || lowerTitle.includes("subagent")) return "subagent";
  if (lowerTitle.includes("swarm")) return "swarm";
  if (
    firstString(rawInput, ["CommandLine", "command_line", "commandLine", "command"]) !== undefined
  ) {
    return "shell";
  }
  const nyteMcp = /^Run mcp_nyte_([A-Za-z0-9_]+)\??$/.exec(title);
  if (nyteMcp?.[1]) return nyteMcp[1];
  const proxied = /^MCP Tool ([A-Za-z0-9_]+)\??$/.exec(title);
  if (proxied?.[1]) return proxied[1];
  if (kind === "execute") return "shell";
  if (kind === "read") return "read";
  if (kind === "edit") return "edit";
  if (kind === "search") return "search";
  return title.trim().length > 0 ? title.trim() : (kind ?? "tool");
}

function normalizeRawInput(
  rawInput: Record<string, unknown> | undefined,
  title: string,
): Record<string, unknown> {
  if (rawInput === undefined) return title.length > 0 ? { title } : {};
  const result: Record<string, unknown> = {};

  const command = firstString(rawInput, ["CommandLine", "command_line", "commandLine", "command"]);
  if (command !== undefined) {
    result.command = boundHead(command);
  }
  const cwd = firstString(rawInput, [
    "Cwd",
    "WorkingDirectory",
    "working_dir",
    "workingDir",
    "cwd",
  ]);
  if (cwd !== undefined) {
    result.cwd = cwd;
  }

  for (const [key, value] of Object.entries(rawInput)) {
    if (
      key === "CommandLine" ||
      key === "command_line" ||
      key === "commandLine" ||
      key === "Cwd" ||
      key === "WorkingDirectory" ||
      key === "working_dir" ||
      key === "workingDir" ||
      key === "toolSummary"
    ) {
      continue;
    }
    if (typeof value === "string") {
      result[key] = value.length > TOOL_TEXT_LIMIT ? boundTail(value) : value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      result[key] = value;
    } else if (Array.isArray(value) || readRecord(value) !== undefined) {
      const encoded = JSON.stringify(value);
      if (encoded.length <= TOOL_TEXT_LIMIT) result[key] = value;
    }
  }

  return result;
}

export function normalizeAntigravityToolUpdate(
  update: Record<string, unknown>,
  previous?: NormalizedToolCall,
): NormalizedToolCall | undefined {
  const id = readString(update.toolCallId);
  if (id === undefined || id.length === 0) return undefined;

  const title = readString(update.title) ?? previous?.title ?? "";
  const kind = readString(update.kind) ?? previous?.kind;
  const rawInput = readRecord(update.rawInput);
  const rawOutput = readRecord(update.rawOutput);

  const exitCode = firstNumber(rawOutput, ["exitCode", "exit_code"]);
  const combinedOutput = firstString(rawOutput, [
    "combinedOutput",
    "combined_output",
    "output",
    "stdout",
  ]);
  const contentText = extractContentText(update.content);
  const rawOutputText =
    combinedOutput ??
    contentText ??
    (typeof update.rawOutput === "string" ? update.rawOutput : undefined);

  const boundedOutput =
    rawOutputText !== undefined ? boundTail(rawOutputText) : previous?.outputText;
  const status = normalizeStatus(readString(update.status) ?? previous?.status, exitCode);
  const name = previous?.name ?? inferToolName(title, kind, rawInput);
  const input =
    rawInput !== undefined ? normalizeRawInput(rawInput, title) : (previous?.input ?? {});
  const isDaemon =
    (rawInput !== undefined && rawInput.IsDaemon === true) || previous?.isDaemon === true;

  let finalOutput = boundedOutput;
  if (
    exitCode !== undefined &&
    exitCode !== 0 &&
    finalOutput !== undefined &&
    !finalOutput.includes(`Exit code ${exitCode}`)
  ) {
    finalOutput = `${finalOutput}\nExit code ${exitCode}.`;
  } else if (exitCode !== undefined && exitCode !== 0 && finalOutput === undefined) {
    finalOutput = `Exit code ${exitCode}.`;
  }

  return {
    id,
    name,
    title,
    kind,
    status,
    input,
    outputText: finalOutput,
    isDaemon,
  };
}

export function antigravityToolOutlivesPrompt(tool: NormalizedToolCall): boolean {
  if (SCHEDULE_TITLES.has(tool.title)) return true;
  return tool.kind === "execute" && tool.isDaemon !== true;
}

export function toolOutcomeFromStatus(status: NormalizedToolCall["status"]): ChatsOutcome {
  return status === "failed" ? "error" : "ok";
}

/**
 * Tracks files recently served via `fs/read_text_file` so Antigravity subagent `client_view_file`
 * calls that stay `in_progress` are repaired to `completed` immediately instead of cascade-failing.
 */
export function makeAntigravityReadRepair(): {
  recordRead(filePath: string): void;
  repair(tool: NormalizedToolCall): NormalizedToolCall;
} {
  const served = new Map<string, number>();

  return {
    recordRead(filePath) {
      served.set(path.resolve(filePath), Date.now());
      if (served.size > 200) {
        const oldest = served.keys().next().value;
        if (oldest !== undefined) served.delete(oldest);
      }
    },
    repair(tool) {
      if (tool.status !== "in_progress" && tool.status !== "pending") return tool;
      const lower = tool.title.toLowerCase();
      if (!lower.includes("client_view_file") && !lower.includes("read_file")) return tool;
      const candidatePath = firstString(tool.input, ["path", "Path", "AbsolutePath", "filePath"]);
      if (candidatePath === undefined) return tool;
      const ts = served.get(path.resolve(candidatePath));
      if (ts === undefined || Date.now() - ts > 60_000) return tool;
      return { ...tool, status: "completed" };
    },
  };
}

export function asksUserChoice(request: AcpPermissionRequest): boolean {
  return request.toolCall.toolCallId.startsWith("interaction_");
}

function readSecurityWarning(option: AcpPermissionOption): string | undefined {
  const warning = readRecord(option._meta?.[SECURITY_WARNING_META_KEY]);
  if (warning === undefined) return undefined;
  const text = readString(warning.message)?.trim() || readString(warning.title)?.trim();
  if (!text) return undefined;
  return text.length > WARNING_TEXT_LIMIT
    ? detachString(`${text.slice(0, WARNING_TEXT_LIMIT - 3)}...`)
    : text;
}

export function buildPermissionPrompt(request: AcpPermissionRequest): {
  readonly text: string;
  readonly actions: ActivityAction[];
  readonly optionByActionId: ReadonlyMap<string, string>;
} {
  const optionByActionId = new Map<string, string>();
  const actions: ActivityAction[] = [];

  if (asksUserChoice(request)) {
    const question = request.toolCall.title?.trim() || "Choose an option:";
    for (const option of request.options) {
      const id = option.optionId.trim();
      if (!id || optionByActionId.has(id)) continue;
      optionByActionId.set(id, id);
      actions.push({ id, label: option.name.trim() || id });
    }
    return { text: question, actions, optionByActionId };
  }

  const lines: string[] = [
    request.toolCall.title?.trim() || "Antigravity requests permission to run a tool.",
  ];
  const rawInput = readRecord(request.toolCall.rawInput);
  const cmd = firstString(rawInput, ["CommandLine", "command_line", "commandLine", "command"]);
  if (cmd) lines.push(`Command: ${boundHead(cmd, 512)}`);

  const findByKind = (kind: string): AcpPermissionOption | undefined =>
    request.options.find((opt) => opt.kind === kind && opt.optionId.trim().length > 0);

  const allowOnce = findByKind("allow_once");
  if (allowOnce) {
    optionByActionId.set("allow_once", allowOnce.optionId);
    actions.push({ id: "allow_once", label: "Allow once" });
  }

  const allowAlways = findByKind("allow_always");
  if (allowAlways) {
    const warning = readSecurityWarning(allowAlways);
    if (warning) lines.push(`Warning: ${warning}`);
    optionByActionId.set("allow_always", allowAlways.optionId);
    actions.push({ id: "allow_always", label: "Allow for this session" });
  }

  const rejectOnce = findByKind("reject_once");
  if (rejectOnce) {
    optionByActionId.set("reject_once", rejectOnce.optionId);
    actions.push({ id: "reject_once", label: "Deny" });
  }

  actions.push({ id: "cancel", label: "Cancel" });
  return { text: lines.join("\n"), actions, optionByActionId };
}

export function permissionResponseFromAction(
  actionId: string | undefined,
  optionByActionId: ReadonlyMap<string, string>,
): AcpPermissionResponse {
  if (actionId === undefined || actionId === "cancel") {
    return { outcome: { outcome: "cancelled" } };
  }
  const optionId = optionByActionId.get(actionId);
  if (optionId === undefined) {
    return { outcome: { outcome: "cancelled" } };
  }
  return { outcome: { outcome: "selected", optionId } };
}

interface ParsedQuestionField {
  readonly id: string;
  readonly prompt: string;
  readonly multiSelect: boolean;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly otherFieldId?: string;
}

const QUESTION_ID_PATTERN = /^q(\d+)$/;

function extractEnumOptions(
  schema: Record<string, unknown>,
): readonly { readonly value: string; readonly label: string }[] {
  const options: { value: string; label: string }[] = [];
  const oneOf = Array.isArray(schema.oneOf)
    ? schema.oneOf
    : Array.isArray(schema.anyOf)
      ? schema.anyOf
      : undefined;
  if (oneOf !== undefined) {
    for (const entryRaw of oneOf) {
      const entry = readRecord(entryRaw);
      const value = readString(entry?.const);
      if (value === undefined) continue;
      options.push({ value, label: readString(entry?.title)?.trim() || value });
    }
    return options;
  }
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    for (let i = 0; i < schema.enum.length; i += 1) {
      const value = readString(schema.enum[i]);
      if (value === undefined) continue;
      const label = readString(names[i])?.trim() || value;
      options.push({ value, label });
    }
  }
  return options;
}

export function parseAntigravityElicitation(
  request: AcpElicitationCreateRequest,
): readonly ParsedQuestionField[] | undefined {
  if (request.mode !== undefined && request.mode !== "form") return undefined;
  const schemaRec = readRecord(request.requestedSchema);
  const props = readRecord(schemaRec?.properties);
  if (props === undefined) return undefined;

  const otherKeys = new Set<string>();
  for (const [key, valRaw] of Object.entries(props)) {
    const val = readRecord(valRaw);
    if (key.endsWith("_other") && val?.type === "string") {
      otherKeys.add(key);
    }
  }

  const fields: ParsedQuestionField[] = [];
  for (const [key, valRaw] of Object.entries(props)) {
    const val = readRecord(valRaw);
    if (otherKeys.has(key) || val === undefined) continue;
    const items = readRecord(val.items);
    const isArray = val.type === "array" && items !== undefined;
    const optionSource = isArray && items !== undefined ? items : val;
    const options = extractEnumOptions(optionSource);
    const prompt =
      readString(val.description)?.trim() ||
      readString(val.title)?.trim() ||
      request.message.trim() ||
      key;
    const companion = `${key}_other`;
    fields.push({
      id: key,
      prompt,
      multiSelect: isArray,
      options,
      otherFieldId: otherKeys.has(companion) ? companion : undefined,
    });
  }

  if (fields.length === 0) return undefined;

  if (fields.every((field) => QUESTION_ID_PATTERN.test(field.id))) {
    fields.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  }

  return fields;
}

export async function handleAntigravityElicitation(
  request: AcpElicitationCreateRequest,
  turn: Turn,
): Promise<AcpElicitationCreateResponse> {
  const fields = parseAntigravityElicitation(request);
  if (fields === undefined) {
    const answer = await turn.ask(request.message || "Provide a response:");
    if (answer.text === undefined || answer.text.trim().length === 0) {
      return { action: "cancel" };
    }
    return { action: "accept", content: { response: answer.text } };
  }

  const content: Record<string, unknown> = {};
  for (const field of fields) {
    const actions: ActivityAction[] | undefined =
      field.options.length > 0 && !field.multiSelect
        ? field.options.map((opt) => ({ id: opt.value, label: opt.label }))
        : undefined;

    const hint =
      field.multiSelect && field.options.length > 0
        ? `\nOptions: ${field.options.map((o) => o.label).join(", ")}`
        : "";
    const act = await turn.ask(`${field.prompt}${hint}`, actions);

    if (act.action !== undefined) {
      content[field.id] = act.action;
      continue;
    }

    const rawText = act.text?.trim() ?? "";
    if (rawText.length === 0) return { action: "cancel" };

    if (field.multiSelect) {
      const validValues = new Set(field.options.map((o) => o.value));
      const parts = rawText
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      const selected: string[] = [];
      const extra: string[] = [];
      for (const part of parts) {
        if (validValues.has(part)) selected.push(part);
        else {
          const byLabel = field.options.find((o) => o.label.toLowerCase() === part.toLowerCase());
          if (byLabel !== undefined) selected.push(byLabel.value);
          else extra.push(part);
        }
      }
      if (selected.length > 0) content[field.id] = selected;
      if (extra.length > 0 && field.otherFieldId !== undefined) {
        content[field.otherFieldId] = extra.join("\n");
      } else if (selected.length === 0) {
        content[field.id] = parts;
      }
    } else if (field.options.length > 0 && field.otherFieldId !== undefined) {
      const match = field.options.find(
        (o) => o.value === rawText || o.label.toLowerCase() === rawText.toLowerCase(),
      );
      if (match !== undefined) content[field.id] = match.value;
      else content[field.otherFieldId] = rawText;
    } else {
      content[field.id] = rawText;
    }
  }

  return { action: "accept", content };
}

function decodeTextBuffer(buf: Buffer): string | undefined {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString("utf16le");
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  const probeLen = Math.min(buf.length, 8000);
  for (let i = 0; i < probeLen; i += 1) {
    if (buf[i] === 0) return undefined;
  }
  return buf.toString("utf8");
}

export async function buildAntigravityPromptBlocks(
  entries: readonly ChatsEntry[],
  turn: Turn,
  capabilities: AcpPromptCapabilities | undefined,
): Promise<AcpContentBlock[]> {
  const blocks: AcpContentBlock[] = [];
  let totalBytes = 0;

  for (const entry of entries) {
    const textParts: string[] = [];
    for (const part of entry.message.parts) {
      if (part.type === "text" && part.text && part.text.trim().length > 0) {
        textParts.push(part.text);
      }
    }
    if (textParts.length > 0) {
      blocks.push({ type: "text", text: textParts.join("\n\n") });
    }

    for (const part of entry.message.parts) {
      if (part.type !== "file" || !part.path) continue;
      const filePath = part.path;
      const fileName = part.name ?? path.basename(filePath);
      const mimeType = (part.mime ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
      const isImage = IMAGE_MIME_TYPES.has(mimeType);
      const isAudio = AUDIO_MIME_TYPES.has(mimeType);
      const isPdf = mimeType === "application/pdf";
      const isText =
        mimeType.startsWith("text/") ||
        TEXT_MIME_TYPES.has(mimeType) ||
        TEXT_EXTENSIONS.has(path.extname(fileName).toLowerCase());

      if (isImage && capabilities?.image === true) {
        try {
          const attached = await turn.attachment(filePath);
          const byteLen = Buffer.byteLength(attached.base64, "base64");
          if (byteLen <= MAX_IMAGE_BYTES && totalBytes + byteLen <= MAX_TOTAL_ATTACHMENT_BYTES) {
            totalBytes += byteLen;
            blocks.push({
              type: "image",
              data: attached.base64,
              mimeType: attached.mime,
              uri: pathToFileURL(filePath).href,
            });
            continue;
          }
        } catch {
          totalBytes += 0;
        }
      }

      if (isAudio && capabilities?.audio === true) {
        try {
          const attached = await turn.attachment(filePath);
          const byteLen = Buffer.byteLength(attached.base64, "base64");
          if (byteLen <= MAX_AUDIO_BYTES && totalBytes + byteLen <= MAX_TOTAL_ATTACHMENT_BYTES) {
            totalBytes += byteLen;
            blocks.push({
              type: "audio",
              data: attached.base64,
              mimeType: attached.mime,
            });
            continue;
          }
        } catch {
          totalBytes += 0;
        }
      }

      if (isPdf && capabilities?.embeddedContext === true) {
        try {
          const info = await stat(filePath);
          if (info.isFile() && totalBytes + info.size <= MAX_TOTAL_ATTACHMENT_BYTES) {
            totalBytes += info.size;
            blocks.push({
              type: "resource_link",
              uri: pathToFileURL(filePath).href,
              name: fileName,
              mimeType,
              size: info.size,
            });
            continue;
          }
        } catch {
          totalBytes += 0;
        }
      }

      if (isText && capabilities?.embeddedContext === true) {
        try {
          const info = await stat(filePath);
          if (
            info.isFile() &&
            info.size <= MAX_TEXT_ATTACHMENT_BYTES &&
            totalBytes + info.size <= MAX_TOTAL_ATTACHMENT_BYTES
          ) {
            const raw = await readFile(filePath);
            const decoded = decodeTextBuffer(raw);
            if (decoded !== undefined) {
              totalBytes += info.size;
              blocks.push({
                type: "resource",
                resource: {
                  uri: pathToFileURL(filePath).href,
                  mimeType: mimeType || "text/plain",
                  text: decoded,
                },
              });
              continue;
            }
          }
        } catch {
          totalBytes += 0;
        }
      }

      blocks.push({
        type: "text",
        text: `[Attached file: ${fileName} (${filePath})]`,
      });
    }
  }

  return blocks;
}

const LOG_SERVER_PORT = /localhost:(\d+)|127\.0\.0\.1:(\d+)/;

/**
 * Waits up to 10s for configured Antigravity MCP servers to settle by polling `GetMcpServerStates`
 * against the local server port reported in `agy`'s `--log-file`.
 */
export async function waitForAntigravityMcpReady(options: {
  readonly logFile: string;
  readonly expectedServers: readonly string[];
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}): Promise<void> {
  if (options.expectedServers.length === 0) return;
  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  let port: string | undefined;

  while (Date.now() < deadline && !options.signal?.aborted) {
    if (port === undefined) {
      try {
        const logText = await readFile(options.logFile, "utf8");
        const match = LOG_SERVER_PORT.exec(logText);
        port = match?.[1] ?? match?.[2];
      } catch {
        port = undefined;
      }
    }

    if (port !== undefined) {
      try {
        const res = await fetch(
          `http://127.0.0.1:${port}/exa.language_server_pb.LanguageServerService/GetMcpServerStates`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
            signal: options.signal,
          },
        );
        if (res.ok) {
          const body = readRecord(await res.json());
          if (body !== undefined && Array.isArray(body.states)) {
            const pending = body.states.some((entryRaw) => {
              const entry = readRecord(entryRaw);
              return readString(entry?.status) === "MCP_SERVER_STATUS_PENDING";
            });
            if (!pending) return;
          }
        }
      } catch {
        port = undefined;
      }
    }

    await sleep(250, undefined, { signal: options.signal }).catch(() => undefined);
  }
}
