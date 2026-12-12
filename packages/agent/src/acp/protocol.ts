import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { Type } from "typebox";
import { Value } from "typebox/value";

export const ACP_PROTOCOL_VERSION = 1;
export const ACP_STARTUP_TIMEOUT_MS = 90_000;
export const ACP_MAX_LINE_BYTES = 16 * 1024 * 1024;
export const ANTIGRAVITY_AUTH_STDOUT_PREFIX =
  "Open the following link to authenticate the ACP server: ";

const RecordSchema = Type.Record(Type.String(), Type.Unknown());

export interface JsonRpcErrorObject {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export class AcpRpcError extends Error {
  readonly method: string;
  readonly code: number;
  readonly data?: unknown;

  constructor(method: string, error: JsonRpcErrorObject) {
    super(error.message);
    this.name = "AcpRpcError";
    this.method = method;
    this.code = error.code;
    this.data = error.data;
  }
}

export class AcpTransportError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AcpTransportError";
  }
}

export interface AcpPromptCapabilities {
  readonly image?: boolean;
  readonly audio?: boolean;
  readonly embeddedContext?: boolean;
}

export interface AcpAgentCapabilities {
  readonly loadSession?: boolean;
  readonly promptCapabilities?: AcpPromptCapabilities;
  readonly mcpCapabilities?: { readonly http?: boolean; readonly sse?: boolean };
  readonly sessionCapabilities?: { readonly resume?: Record<string, unknown> };
  readonly _meta?: Record<string, unknown>;
}

export interface AcpInitializeResult {
  readonly protocolVersion: number;
  readonly agentInfo?: {
    readonly name?: string;
    readonly version?: string;
    readonly title?: string;
  };
  readonly agentCapabilities?: AcpAgentCapabilities;
  readonly authMethods?: readonly {
    readonly id: string;
    readonly name?: string;
    readonly description?: string;
  }[];
}

export interface AcpConfigOptionValue {
  readonly value: string;
  readonly name?: string;
  readonly description?: string;
}

export interface AcpConfigOption {
  readonly id: string;
  readonly name?: string;
  readonly category?: string;
  readonly currentValue?: string;
  readonly options?: readonly AcpConfigOptionValue[];
}

export interface AcpModelInfo {
  readonly modelId: string;
  readonly name?: string;
  readonly description?: string;
}

export interface AcpModelsState {
  readonly currentModelId?: string;
  readonly availableModels?: readonly AcpModelInfo[];
}

export interface AcpModesState {
  readonly currentModeId?: string;
  readonly availableModes?: readonly { readonly id: string; readonly name?: string }[];
}

export interface AcpSessionOpenResult {
  readonly sessionId: string;
  readonly configOptions?: readonly AcpConfigOption[];
  readonly models?: AcpModelsState;
  readonly modes?: AcpModesState;
}

export interface AcpMcpHttpServer {
  readonly type: "http";
  readonly name: string;
  readonly url: string;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
}

export type AcpContentBlock =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "image";
      readonly data: string;
      readonly mimeType: string;
      readonly uri?: string;
    }
  | { readonly type: "audio"; readonly data: string; readonly mimeType: string }
  | {
      readonly type: "resource_link";
      readonly uri: string;
      readonly name: string;
      readonly mimeType?: string;
      readonly size?: number;
    }
  | {
      readonly type: "resource";
      readonly resource: {
        readonly uri: string;
        readonly mimeType?: string;
        readonly text: string;
      };
    };

export interface AcpPromptResult {
  readonly stopReason: string;
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly cachedReadTokens?: number;
    readonly cachedWriteTokens?: number;
    readonly totalTokens?: number;
  };
}

export interface AcpPermissionOption {
  readonly optionId: string;
  readonly name: string;
  readonly kind: string;
  readonly _meta?: Record<string, unknown>;
}

export interface AcpPermissionRequest {
  readonly sessionId: string;
  readonly toolCall: {
    readonly toolCallId: string;
    readonly title?: string;
    readonly kind?: string;
    readonly rawInput?: unknown;
  };
  readonly options: readonly AcpPermissionOption[];
}

export type AcpPermissionResponse =
  | { readonly outcome: { readonly outcome: "selected"; readonly optionId: string } }
  | { readonly outcome: { readonly outcome: "cancelled" } };

export interface AcpReadTextFileRequest {
  readonly sessionId: string;
  readonly path: string;
  readonly line?: number;
  readonly limit?: number;
}

export interface AcpElicitationCreateRequest {
  readonly sessionId?: string;
  readonly mode?: string;
  readonly message: string;
  readonly requestedSchema?: unknown;
}

export type AcpElicitationCreateResponse =
  | { readonly action: "accept"; readonly content: Record<string, unknown> }
  | { readonly action: "decline" | "cancel" };

export interface AcpSessionUpdateNotification {
  readonly sessionId: string;
  readonly update: Record<string, unknown>;
}

export interface AcpClientHandlers {
  onSessionUpdate?(notification: AcpSessionUpdateNotification): void;
  onReadTextFile?(request: AcpReadTextFileRequest): Promise<{ readonly content: string }>;
  onRequestPermission?(request: AcpPermissionRequest): Promise<AcpPermissionResponse>;
  onElicitationCreate?(request: AcpElicitationCreateRequest): Promise<AcpElicitationCreateResponse>;
  onAuthorizationUrl?(url: string): void;
  onStderr?(line: string): void;
  onExit?(info: { readonly code: number | null; readonly signal: NodeJS.Signals | null }): void;
}

export interface AcpSpawnOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly handlers?: AcpClientHandlers;
}

interface PendingRequest {
  readonly method: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
  readonly timer?: NodeJS.Timeout;
}

export function readRecord(value: unknown): Record<string, unknown> | undefined {
  return Value.Check(RecordSchema, value) ? value : undefined;
}

export function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function readBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export function parseConfigOption(raw: unknown): AcpConfigOption | undefined {
  const rec = readRecord(raw);
  if (rec === undefined) return undefined;
  const id = readString(rec.id);
  if (id === undefined) return undefined;
  let options: AcpConfigOptionValue[] | undefined;
  if (Array.isArray(rec.options)) {
    options = [];
    for (const entry of rec.options) {
      const opt = readRecord(entry);
      const value = readString(opt?.value);
      if (value === undefined) continue;
      options.push({
        value,
        name: readString(opt?.name),
        description: readString(opt?.description),
      });
    }
  }
  return {
    id,
    name: readString(rec.name),
    category: readString(rec.category),
    currentValue: readString(rec.currentValue),
    options,
  };
}

export function parseInitializeResult(raw: unknown): AcpInitializeResult {
  const rec = readRecord(raw);
  const info = readRecord(rec?.agentInfo);
  const caps = readRecord(rec?.agentCapabilities);
  const promptCaps = readRecord(caps?.promptCapabilities);
  const mcpCaps = readRecord(caps?.mcpCapabilities);
  const sessionCaps = readRecord(caps?.sessionCapabilities);

  const authMethods: { id: string; name?: string; description?: string }[] = [];
  if (Array.isArray(rec?.authMethods)) {
    for (const entry of rec.authMethods) {
      const item = readRecord(entry);
      const id = readString(item?.id);
      if (id === undefined) continue;
      authMethods.push({
        id,
        name: readString(item?.name),
        description: readString(item?.description),
      });
    }
  }

  return {
    protocolVersion: readNumber(rec?.protocolVersion) ?? ACP_PROTOCOL_VERSION,
    agentInfo:
      info === undefined
        ? undefined
        : {
            name: readString(info.name),
            version: readString(info.version),
            title: readString(info.title),
          },
    agentCapabilities:
      caps === undefined
        ? undefined
        : {
            loadSession: readBoolean(caps.loadSession),
            promptCapabilities:
              promptCaps === undefined
                ? undefined
                : {
                    image: readBoolean(promptCaps.image),
                    audio: readBoolean(promptCaps.audio),
                    embeddedContext: readBoolean(promptCaps.embeddedContext),
                  },
            mcpCapabilities:
              mcpCaps === undefined
                ? undefined
                : {
                    http: readBoolean(mcpCaps.http),
                    sse: readBoolean(mcpCaps.sse),
                  },
            sessionCapabilities:
              sessionCaps === undefined ? undefined : { resume: readRecord(sessionCaps.resume) },
            _meta: readRecord(caps._meta),
          },
    authMethods: authMethods.length > 0 ? authMethods : undefined,
  };
}

export function parseSessionOpenResult(raw: unknown): AcpSessionOpenResult {
  const rec = readRecord(raw);
  const configOptions: AcpConfigOption[] = [];
  if (Array.isArray(rec?.configOptions)) {
    for (const entry of rec.configOptions) {
      const parsed = parseConfigOption(entry);
      if (parsed !== undefined) configOptions.push(parsed);
    }
  }

  const modelsRec = readRecord(rec?.models);
  const availableModels: AcpModelInfo[] = [];
  if (Array.isArray(modelsRec?.availableModels)) {
    for (const entry of modelsRec.availableModels) {
      const item = readRecord(entry);
      const modelId = readString(item?.modelId);
      if (modelId === undefined) continue;
      availableModels.push({
        modelId,
        name: readString(item?.name),
        description: readString(item?.description),
      });
    }
  }

  const modesRec = readRecord(rec?.modes);
  const availableModes: { id: string; name?: string }[] = [];
  if (Array.isArray(modesRec?.availableModes)) {
    for (const entry of modesRec.availableModes) {
      const item = readRecord(entry);
      const id = readString(item?.id);
      if (id === undefined) continue;
      availableModes.push({ id, name: readString(item?.name) });
    }
  }

  return {
    sessionId: readString(rec?.sessionId) ?? "",
    configOptions: configOptions.length > 0 ? configOptions : undefined,
    models:
      modelsRec === undefined
        ? undefined
        : {
            currentModelId: readString(modelsRec.currentModelId),
            availableModels: availableModels.length > 0 ? availableModels : undefined,
          },
    modes:
      modesRec === undefined
        ? undefined
        : {
            currentModeId: readString(modesRec.currentModeId),
            availableModes: availableModes.length > 0 ? availableModes : undefined,
          },
  };
}

export function parsePromptResult(raw: unknown): AcpPromptResult {
  const rec = readRecord(raw);
  const usageRec = readRecord(rec?.usage);
  return {
    stopReason: readString(rec?.stopReason) ?? "end_turn",
    usage:
      usageRec === undefined
        ? undefined
        : {
            inputTokens: readNumber(usageRec.inputTokens),
            outputTokens: readNumber(usageRec.outputTokens),
            cachedReadTokens: readNumber(usageRec.cachedReadTokens),
            cachedWriteTokens: readNumber(usageRec.cachedWriteTokens),
            totalTokens: readNumber(usageRec.totalTokens),
          },
  };
}

export class AcpClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly handlers: AcpClientHandlers;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly exited: Promise<{
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
  }>;
  private nextId = 1;
  private closed = false;
  private exitInfo:
    | { readonly code: number | null; readonly signal: NodeJS.Signals | null }
    | undefined;
  private stdoutChunks: Buffer[] = [];
  private stdoutBytes = 0;
  private stderrBuf = "";
  // WARNING: Serializes prompt vs cancel so session/cancel never races ahead of session/prompt.
  private promptGate = Promise.resolve();
  private activePromptCount = 0;
  private afterPrompts?: Promise<void>;

  constructor(options: AcpSpawnOptions) {
    this.handlers = options.handlers ?? {};
    // WARNING: Detached so the agent leads its own process group, and Stop can end everything it started with one signal.
    this.child = spawn(options.command, [...options.args], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });

    const exitDeferred = Promise.withResolvers<{
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
    }>();
    this.exited = exitDeferred.promise;

    this.child.stdout.on("data", (chunk: Buffer) => {
      this.consumeStdout(chunk);
    });

    this.child.stderr.on("data", (chunk: Buffer) => {
      this.consumeStderr(chunk);
    });

    this.child.on("error", (error: Error) => {
      const transportError = new AcpTransportError(`ACP process error: ${error.message}`, {
        cause: error,
      });
      this.failAllPending(transportError);
    });

    this.child.on("close", (code, signal) => {
      this.closed = true;
      this.exitInfo = { code, signal };
      const reason =
        signal !== null
          ? `ACP process exited after signal ${signal}.`
          : code !== null
            ? `ACP process exited with code ${code}.`
            : "ACP process exited unexpectedly.";
      this.failAllPending(new AcpTransportError(reason));
      this.handlers.onExit?.(this.exitInfo);
      exitDeferred.resolve(this.exitInfo);
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /**
   * Holds what the agent sends while none of its prompts is unanswered until `ended` resolves, then
   * delivers it in order: an agent that goes on after answering is doing detached work, which can't
   * be recorded until the run it answered has ended.
   */
  holdAfterPrompts(ended: Promise<void>): void {
    this.afterPrompts = ended;
    void ended.then(() => {
      if (this.afterPrompts === ended) this.afterPrompts = undefined;
    });
  }

  private prompting(): boolean {
    for (const pending of this.pending.values()) {
      if (pending.method === "session/prompt") return true;
    }
    return false;
  }

  async request(
    method: string,
    params: unknown,
    options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<unknown> {
    if (this.closed) {
      throw new AcpTransportError(`ACP process already closed before ${method}.`);
    }
    options?.signal?.throwIfAborted();

    const id = this.nextId++;
    const deferred = Promise.withResolvers<unknown>();
    const cleanup: (() => void)[] = [];

    let timer: NodeJS.Timeout | undefined;
    if (options?.timeoutMs !== undefined && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          deferred.reject(
            new AcpTransportError(`ACP request ${method} timed out after ${options.timeoutMs} ms.`),
          );
        }
      }, options.timeoutMs);
    }

    if (options?.signal !== undefined) {
      const onAbort = (): void => {
        if (this.pending.delete(id)) {
          if (timer !== undefined) clearTimeout(timer);
          deferred.reject(
            options.signal?.reason ?? new AcpTransportError(`ACP request ${method} aborted.`),
          );
        }
      };
      options.signal.addEventListener("abort", onAbort, { once: true });
      cleanup.push(() => options.signal?.removeEventListener("abort", onAbort));
    }

    this.pending.set(id, {
      method,
      resolve: deferred.resolve,
      reject: deferred.reject,
      timer,
    });

    try {
      this.writeMessage({ jsonrpc: "2.0", id, method, params });
      return await deferred.promise;
    } finally {
      for (const fn of cleanup) fn();
    }
  }

  notify(method: string, params: unknown): void {
    if (this.closed) return;
    this.writeMessage({ jsonrpc: "2.0", method, params });
  }

  async prompt(
    params: { readonly sessionId: string; readonly prompt: readonly AcpContentBlock[] },
    options?: { readonly signal?: AbortSignal },
  ): Promise<AcpPromptResult> {
    const startGate = this.promptGate;
    const release = Promise.withResolvers<void>();
    this.promptGate = startGate.then(() => release.promise);
    await startGate;

    this.activePromptCount += 1;
    const requestPromise = this.request("session/prompt", params, options);
    release.resolve();

    try {
      return parsePromptResult(await requestPromise);
    } finally {
      this.activePromptCount = Math.max(0, this.activePromptCount - 1);
    }
  }

  async cancel(sessionId: string): Promise<void> {
    await this.promptGate;
    if (this.closed || this.activePromptCount === 0) return;
    this.notify("session/cancel", { sessionId });
  }

  async close(): Promise<void> {
    if (this.closed) {
      await this.exited;
      return;
    }

    this.closed = true;
    this.child.stdin.destroy();
    this.signalGroup("SIGTERM");

    const settled = await Promise.race([
      this.exited.then(() => true),
      sleep(3000).then(() => false),
    ]);

    this.kill();
    if (!settled) await this.exited;
  }

  /**
   * Ends the agent and every process in its group at once, without asking, and lets go of its
   * pipes, so its pending requests fail even when a process outside the group still holds them.
   */
  kill(): void {
    this.signalGroup("SIGKILL");
    this.child.stdin.destroy();
    this.child.stdout.destroy();
    this.child.stderr.destroy();
  }

  private signalGroup(signal: NodeJS.Signals): void {
    const pid = this.child.pid;

    if (pid === undefined) return;

    try {
      process.kill(-pid, signal);
    } catch {
      this.child.kill(signal);
    }
  }

  private writeMessage(payload: Record<string, unknown>): void {
    const line = `${JSON.stringify(payload)}\n`;
    this.child.stdin.write(line, "utf8");
  }

  private consumeStdout(chunk: Buffer): void {
    let offset = 0;

    while (offset < chunk.length) {
      const nl = chunk.indexOf(0x0a, offset);
      if (nl === -1) {
        const tail = chunk.subarray(offset);
        this.stdoutBytes += tail.length;
        if (this.stdoutBytes > ACP_MAX_LINE_BYTES) {
          this.stdoutChunks = [];
          this.stdoutBytes = 0;
          this.failAllPending(
            new AcpTransportError(`ACP stdout line exceeded ${ACP_MAX_LINE_BYTES} bytes.`),
          );
          this.child.kill("SIGKILL");
          return;
        }
        this.stdoutChunks.push(tail);
        return;
      }

      const part = chunk.subarray(offset, nl);
      const total = this.stdoutBytes + part.length;
      if (total > ACP_MAX_LINE_BYTES) {
        this.stdoutChunks = [];
        this.stdoutBytes = 0;
        this.failAllPending(
          new AcpTransportError(`ACP stdout line exceeded ${ACP_MAX_LINE_BYTES} bytes.`),
        );
        this.child.kill("SIGKILL");
        return;
      }

      const raw =
        this.stdoutChunks.length === 0 ? part : Buffer.concat([...this.stdoutChunks, part], total);
      this.stdoutChunks = [];
      this.stdoutBytes = 0;
      offset = nl + 1;

      const line = raw.toString("utf8").replace(/\r$/, "");
      this.handleStdoutLine(line);
    }
  }

  private consumeStderr(chunk: Buffer): void {
    this.stderrBuf += chunk.toString("utf8");
    for (;;) {
      const nl = this.stderrBuf.indexOf("\n");
      if (nl === -1) break;
      const line = this.stderrBuf.slice(0, nl).replace(/\r$/, "");
      this.stderrBuf = this.stderrBuf.slice(nl + 1);
      if (line.length > 0) this.handlers.onStderr?.(line);
    }
  }

  private handleStdoutLine(line: string): void {
    if (line.trim().length === 0) return;

    if (line.startsWith(ANTIGRAVITY_AUTH_STDOUT_PREFIX)) {
      const url = line.slice(ANTIGRAVITY_AUTH_STDOUT_PREFIX.length).trim();
      if (url.length > 0) this.handlers.onAuthorizationUrl?.(url);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.handlers.onStderr?.(line);
      return;
    }

    const msg = readRecord(parsed);
    if (msg === undefined) return;

    const hasId = typeof msg.id === "number" || typeof msg.id === "string";
    const method = readString(msg.method);

    if (hasId && method === undefined) {
      this.handleResponse(msg);
      return;
    }

    const held = this.prompting() ? undefined : this.afterPrompts;
    if (held !== undefined) {
      void held.then(() => {
        if (!this.closed) this.handleStdoutLine(line);
      });
      return;
    }

    if (hasId && method !== undefined) {
      void this.handleServerRequest(msg.id, method, msg.params);
      return;
    }

    if (method !== undefined) {
      this.handleNotification(method, msg.params);
    }
  }

  private handleResponse(msg: Record<string, unknown>): void {
    const id = typeof msg.id === "number" ? msg.id : Number(msg.id);
    const pending = this.pending.get(id);
    if (pending === undefined) return;
    this.pending.delete(id);
    if (pending.timer !== undefined) clearTimeout(pending.timer);

    const errRec = readRecord(msg.error);
    if (errRec !== undefined) {
      const code = readNumber(errRec.code) ?? -32_603;
      const message = readString(errRec.message) ?? "ACP request failed.";
      pending.reject(new AcpRpcError(pending.method, { code, message, data: errRec.data }));
      return;
    }

    pending.resolve(msg.result);
  }

  private handleNotification(method: string, params: unknown): void {
    const rec = readRecord(params);
    if (method !== "session/update" || rec === undefined) return;
    const sessionId = readString(rec.sessionId);
    const update = readRecord(rec.update);
    if (sessionId === undefined || update === undefined) return;
    this.handlers.onSessionUpdate?.({ sessionId, update });
  }

  private async handleServerRequest(id: unknown, method: string, params: unknown): Promise<void> {
    try {
      let result: unknown;
      if (method === "fs/read_text_file" && this.handlers.onReadTextFile !== undefined) {
        result = await this.handlers.onReadTextFile(parseReadTextFileRequest(params));
      } else if (
        method === "session/request_permission" &&
        this.handlers.onRequestPermission !== undefined
      ) {
        result = await this.handlers.onRequestPermission(parsePermissionRequest(params));
      } else if (
        method === "elicitation/create" &&
        this.handlers.onElicitationCreate !== undefined
      ) {
        result = await this.handlers.onElicitationCreate(parseElicitationRequest(params));
      } else {
        this.writeMessage({
          jsonrpc: "2.0",
          id,
          error: { code: -32_601, message: `Method ${method} is not supported by this client.` },
        });
        return;
      }

      this.writeMessage({ jsonrpc: "2.0", id, result });
    } catch (error) {
      const code = error instanceof AcpRpcError ? error.code : -32_603;
      const message = error instanceof Error ? error.message : String(error);
      this.writeMessage({ jsonrpc: "2.0", id, error: { code, message } });
    }
  }

  private failAllPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      pending.reject(error);
    }
  }
}

function parseReadTextFileRequest(params: unknown): AcpReadTextFileRequest {
  const rec = readRecord(params);
  if (rec === undefined) {
    throw new AcpRpcError("fs/read_text_file", { code: -32_602, message: "Invalid params." });
  }
  const sessionId = readString(rec.sessionId) ?? "";
  const filePath = readString(rec.path);
  if (filePath === undefined || filePath.length === 0) {
    throw new AcpRpcError("fs/read_text_file", { code: -32_602, message: "Missing path." });
  }
  return {
    sessionId,
    path: filePath,
    line: readNumber(rec.line),
    limit: readNumber(rec.limit),
  };
}

function parsePermissionRequest(params: unknown): AcpPermissionRequest {
  const rec = readRecord(params);
  const toolCall = readRecord(rec?.toolCall);
  if (rec === undefined || toolCall === undefined) {
    throw new AcpRpcError("session/request_permission", {
      code: -32_602,
      message: "Invalid permission request.",
    });
  }
  const options: AcpPermissionOption[] = [];
  if (Array.isArray(rec.options)) {
    for (const entry of rec.options) {
      const item = readRecord(entry);
      if (item === undefined) continue;
      const optionId = readString(item.optionId);
      const name = readString(item.name);
      const kind = readString(item.kind);
      if (optionId === undefined || name === undefined || kind === undefined) continue;
      options.push({
        optionId,
        name,
        kind,
        _meta: readRecord(item._meta),
      });
    }
  }
  return {
    sessionId: readString(rec.sessionId) ?? "",
    toolCall: {
      toolCallId: readString(toolCall.toolCallId) ?? "",
      title: readString(toolCall.title),
      kind: readString(toolCall.kind),
      rawInput: toolCall.rawInput,
    },
    options,
  };
}

function parseElicitationRequest(params: unknown): AcpElicitationCreateRequest {
  const rec = readRecord(params);
  if (rec === undefined) {
    throw new AcpRpcError("elicitation/create", {
      code: -32_602,
      message: "Invalid elicitation request.",
    });
  }
  return {
    sessionId: readString(rec.sessionId),
    mode: readString(rec.mode),
    message: readString(rec.message) ?? "",
    requestedSchema: rec.requestedSchema,
  };
}
