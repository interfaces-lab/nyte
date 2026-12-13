import { spawn } from "node:child_process";
import os from "node:os";
import type { ModelsModel, ModelsProvider, ModelsStep, StoreThinking } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import { VERSION } from "../version.ts";
import {
  buildAntigravityAcpArgs,
  buildAntigravityEnv,
  hasAntigravityStoredToken,
  probeAntigravityInstall,
} from "./antigravity-install.ts";
import type { AntigravityInstallProbe } from "./antigravity-install.ts";
import { antigravitySteersWithPrompt } from "./antigravity-protocol.ts";
import { createAntigravityUsageReader } from "./antigravity-usage.ts";
import type { AntigravityUsageReader } from "./antigravity-usage.ts";
import {
  ACP_PROTOCOL_VERSION,
  ACP_STARTUP_TIMEOUT_MS,
  AcpClient,
  AcpRpcError,
  parseInitializeResult,
  parseSessionOpenResult,
  readNumber,
  readRecord,
  readString,
} from "./protocol.ts";
import type { AcpConfigOption, AcpInitializeResult, AcpSessionOpenResult } from "./protocol.ts";

export const ANTIGRAVITY_PROVIDER_ID = "antigravity";
const CATALOG_BLOB_NAME = "antigravity/catalog";
const NO_BROWSER_PREFIX = "No browser is available here";
const AUTH_URL_PATTERN = /https:\/\/accounts\.google\.com\/[^\s"'<>]+/;

function parseStoreThinking(raw: unknown): StoreThinking | undefined {
  if (typeof raw !== "string") return undefined;
  switch (raw.trim().toLowerCase()) {
    case "off":
      return "off";
    case "minimal":
      return "minimal";
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    case "xhigh":
      return "xhigh";
    case "max":
      return "max";
    default:
      return undefined;
  }
}

export interface AntigravityCatalog {
  readonly models: readonly ModelsModel[];
  readonly authenticated: boolean;
  readonly updatedAt: string;
}

export const FALLBACK_ANTIGRAVITY_MODELS: readonly ModelsModel[] = [
  {
    id: "gemini-3.1-pro",
    name: "Gemini 3.1 Pro",
    context_window: 1_000_000,
    max_tokens: 65_536,
    images: true,
    thinking: ["low", "medium", "high"],
  },
  {
    id: "gemini-3-flash",
    name: "Gemini 3 Flash",
    context_window: 1_000_000,
    max_tokens: 65_536,
    images: true,
    thinking: ["low", "medium", "high"],
  },
];

export function requiresAntigravitySignIn(error: unknown): boolean {
  if (!(error instanceof AcpRpcError)) return false;
  return (
    error.code === -32_000 ||
    (error.code === -32_603 && error.message.startsWith(NO_BROWSER_PREFIX))
  );
}

export function extractAntigravityModels(
  opened: AcpSessionOpenResult,
  init?: AcpInitializeResult,
): ModelsModel[] {
  const thoughtOption = opened.configOptions?.find(
    (opt) => opt.id === "thought_level" || opt.category === "thought_level",
  );
  const thinking = extractThinkingLevels(thoughtOption);
  const supportsImages = init?.agentCapabilities?.promptCapabilities?.image !== false;

  const capabilities = {
    images: supportsImages ? true : undefined,
    thinking: thinking.length > 0 ? thinking : undefined,
    default_thinking: parseStoreThinking(thoughtOption?.currentValue),
    steer: init === undefined ? undefined : antigravitySteersWithPrompt(init),
  };

  const modelOption = opened.configOptions?.find(
    (opt) => opt.id === "model" || opt.category === "model",
  );
  const found: ModelsModel[] = [];
  const seen = new Set<string>();

  if (modelOption?.options !== undefined) {
    for (const option of modelOption.options) {
      if (option.value.trim().length === 0 || seen.has(option.value)) continue;
      seen.add(option.value);
      found.push({
        id: option.value,
        name: option.name?.trim() || option.value,
        context_window: 200_000,
        max_tokens: 65_536,
        ...capabilities,
      });
    }
  }

  if (found.length === 0 && opened.models?.availableModels !== undefined) {
    for (const model of opened.models.availableModels) {
      if (model.modelId.trim().length === 0 || seen.has(model.modelId)) continue;
      seen.add(model.modelId);
      found.push({
        id: model.modelId,
        name: model.name?.trim() || model.modelId,
        context_window: 200_000,
        max_tokens: 65_536,
        ...capabilities,
      });
    }
  }

  return found;
}

function extractThinkingLevels(option: AcpConfigOption | undefined): StoreThinking[] {
  if (option?.options === undefined) return [];
  const levels: StoreThinking[] = [];
  for (const item of option.options) {
    const level = parseStoreThinking(item.value);
    if (level !== undefined) levels.push(level);
  }
  return levels;
}

export function extractLoginCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      const code = parsed.searchParams.get("code")?.trim();
      if (code && code.length > 0) return code;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export interface AntigravityAuthController {
  describe(signal?: AbortSignal): Promise<ModelsProvider | undefined>;
  refresh(signal?: AbortSignal): Promise<void>;
  login(options: {
    readonly signal: AbortSignal;
    readonly show: (step: ModelsStep) => void;
    readonly prompt: (step: ModelsStep) => Promise<string>;
  }): Promise<void>;
  logout(signal?: AbortSignal): Promise<void>;
  recordCatalog(models: readonly ModelsModel[], authenticated: boolean): Promise<void>;
  getExecutable(signal?: AbortSignal): Promise<AntigravityInstallProbe>;
}

export function createAntigravityController(options?: {
  readonly link?: Link;
  readonly env?: NodeJS.ProcessEnv;
  readonly onChange?: () => void;
}): AntigravityAuthController {
  const baseEnv = options?.env ?? process.env;
  const usageReader: AntigravityUsageReader = createAntigravityUsageReader(baseEnv);
  let cachedCatalog: AntigravityCatalog | undefined;
  let lastProbe: AntigravityInstallProbe | undefined;

  const readStoredCatalog = async (
    signal?: AbortSignal,
  ): Promise<AntigravityCatalog | undefined> => {
    if (cachedCatalog !== undefined) return cachedCatalog;
    if (options?.link === undefined) return undefined;
    try {
      const server = await options.link.server(signal);
      const blob = await server.call("blobs.read", { name: CATALOG_BLOB_NAME }, { signal });
      if (blob.value === undefined) return undefined;
      const parsed = readRecord(JSON.parse(blob.value));
      if (parsed === undefined || !Array.isArray(parsed.models)) return undefined;
      const models: ModelsModel[] = [];
      for (const entryRaw of parsed.models) {
        const entry = readRecord(entryRaw);
        if (entry === undefined) continue;
        const id = readString(entry.id);
        const name = readString(entry.name);
        if (!id || !name) continue;
        const thinking: StoreThinking[] = [];
        if (Array.isArray(entry.thinking)) {
          for (const t of entry.thinking) {
            const level = parseStoreThinking(t);
            if (level !== undefined) thinking.push(level);
          }
        }
        models.push({
          id,
          name,
          context_window: readNumber(entry.context_window) ?? 200_000,
          max_tokens: readNumber(entry.max_tokens) ?? 65_536,
          default_thinking: parseStoreThinking(entry.default_thinking),
          steer: typeof entry.steer === "boolean" ? entry.steer : undefined,
          images: entry.images === true ? true : undefined,
          thinking: thinking.length > 0 ? thinking : undefined,
        });
      }
      cachedCatalog = {
        models,
        authenticated: parsed.authenticated === true,
        updatedAt: readString(parsed.updatedAt) ?? new Date().toISOString(),
      };
      return cachedCatalog;
    } catch {
      return undefined;
    }
  };

  const writeStoredCatalog = async (
    catalog: AntigravityCatalog,
    signal?: AbortSignal,
  ): Promise<void> => {
    cachedCatalog = catalog;
    if (options?.link === undefined) return;
    const server = await options.link.server(signal).catch(() => undefined);
    if (server === undefined) return;
    await server
      .call("blobs.write", { name: CATALOG_BLOB_NAME, value: JSON.stringify(catalog) }, { signal })
      .catch(() => undefined);
  };

  const getExecutable = async (signal?: AbortSignal): Promise<AntigravityInstallProbe> => {
    const probe = await probeAntigravityInstall({ link: options?.link, env: baseEnv, signal });
    lastProbe = probe;
    return probe;
  };

  const probeSessionCatalog = async (
    executablePath: string,
    signal?: AbortSignal,
  ): Promise<{ readonly authenticated: boolean; readonly models: ModelsModel[] }> => {
    const client = new AcpClient({
      command: executablePath,
      args: buildAntigravityAcpArgs(),
      cwd: os.homedir(),
      env: buildAntigravityEnv(baseEnv, { headlessAuth: true }),
    });

    try {
      const init = parseInitializeResult(
        await client.request(
          "initialize",
          {
            protocolVersion: ACP_PROTOCOL_VERSION,
            clientInfo: { name: "nyte", title: "Nyte", version: VERSION },
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
            },
          },
          { timeoutMs: ACP_STARTUP_TIMEOUT_MS, signal },
        ),
      );

      try {
        await client.request(
          "authenticate",
          { methodId: "oauth-personal" },
          { timeoutMs: ACP_STARTUP_TIMEOUT_MS, signal },
        );
      } catch (error) {
        if (requiresAntigravitySignIn(error)) {
          return { authenticated: false, models: [] };
        }
        throw error;
      }

      const opened = parseSessionOpenResult(
        await client.request(
          "session/new",
          { cwd: os.homedir(), mcpServers: [] },
          { timeoutMs: ACP_STARTUP_TIMEOUT_MS, signal },
        ),
      );

      return {
        authenticated: true,
        models: extractAntigravityModels(opened, init),
      };
    } finally {
      await client.close();
    }
  };

  return {
    getExecutable,

    async recordCatalog(models, authenticated) {
      if (models.length === 0) return;
      const existing = cachedCatalog;
      const changed =
        existing === undefined ||
        existing.authenticated !== authenticated ||
        existing.models.length !== models.length ||
        existing.models.some((m, i) => m.id !== models[i]?.id);
      if (!changed) return;
      await writeStoredCatalog({
        models: [...models],
        authenticated,
        updatedAt: new Date().toISOString(),
      });
      options?.onChange?.();
    },

    async describe(signal) {
      const probe = lastProbe ?? (await getExecutable(signal));
      if (!probe.available || probe.executablePath === undefined) {
        return undefined;
      }

      const stored = await readStoredCatalog(signal);
      const hasToken = stored?.authenticated === true || (await hasAntigravityStoredToken(baseEnv));
      const limits = hasToken
        ? await usageReader.read({
            executablePath: probe.executablePath,
            version: probe.version,
            signal,
          })
        : undefined;

      const models =
        stored !== undefined && stored.models.length > 0
          ? [...stored.models]
          : [...FALLBACK_ANTIGRAVITY_MODELS];

      return {
        id: ANTIGRAVITY_PROVIDER_ID,
        name: "Antigravity",
        kind: "acp",
        configured: hasToken,
        sign_in: [{ method: "oauth", name: "Google account", subscription: true }],
        accounts: hasToken
          ? [{ id: "google", label: "Google account", method: "oauth", active: true }]
          : [],
        limits,
        models,
      };
    },

    async refresh(signal) {
      const probe = await getExecutable(signal);
      if (!probe.available || probe.executablePath === undefined) return;
      const result = await probeSessionCatalog(probe.executablePath, signal);
      await writeStoredCatalog(
        {
          models: result.models.length > 0 ? result.models : (cachedCatalog?.models ?? []),
          authenticated: result.authenticated,
          updatedAt: new Date().toISOString(),
        },
        signal,
      );
      if (result.authenticated) {
        await usageReader.read({
          executablePath: probe.executablePath,
          version: probe.version,
          force: true,
          signal,
        });
      } else {
        usageReader.clear();
      }
    },

    async login({ signal, show, prompt }) {
      const probe = await getExecutable(signal);
      if (!probe.available || probe.executablePath === undefined) {
        throw new Error(probe.reason ?? "Install Google Antigravity CLI (`agy`) first.");
      }

      show({ type: "waiting", message: "Starting Antigravity sign-in..." });

      const env = buildAntigravityEnv(baseEnv, { headlessAuth: true });
      const child = spawn(probe.executablePath, ["acp", "--login"], {
        cwd: os.homedir(),
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let authUrlFound = false;
      let outputLog = "";
      const urlDeferred = Promise.withResolvers<string>();
      const exitDeferred = Promise.withResolvers<number | null>();

      const inspectChunk = (chunk: Buffer): void => {
        const text = chunk.toString("utf8");
        outputLog += text;
        if (!authUrlFound) {
          const match = AUTH_URL_PATTERN.exec(outputLog);
          if (match?.[0]) {
            authUrlFound = true;
            urlDeferred.resolve(match[0]);
          }
        }
      };

      child.stdout.on("data", inspectChunk);
      child.stderr.on("data", inspectChunk);
      child.once("error", (err) => {
        urlDeferred.reject(err);
        exitDeferred.reject(err);
      });
      child.once("close", (code) => {
        if (!authUrlFound) {
          urlDeferred.reject(
            new Error(
              outputLog.trim() ||
                `agy acp --login exited with code ${String(code)} before printing a sign-in link.`,
            ),
          );
        }
        exitDeferred.resolve(code);
      });

      const onAbort = (): void => {
        child.kill("SIGTERM");
        urlDeferred.reject(signal.reason ?? new Error("Sign-in canceled."));
      };
      signal.addEventListener("abort", onAbort, { once: true });

      try {
        const url = await urlDeferred.promise;
        show({
          type: "open",
          url,
          message:
            "Sign in with Google in your browser, then paste the code or redirect URL below.",
        });

        const pasted = await prompt({
          type: "paste",
          message: "Paste the Google sign-in code or callback URL:",
          placeholder: "4/0A... or http://localhost:...",
        });

        const code = extractLoginCode(pasted);
        if (code.length === 0) {
          throw new Error("No sign-in code was entered.");
        }

        show({ type: "waiting", message: "Verifying Google sign-in..." });
        child.stdin.write(`${code}\n`, "utf8");
        child.stdin.end();

        const exitCode = await exitDeferred.promise;
        if (exitCode !== 0) {
          throw new Error(
            outputLog.trim() || `Antigravity sign-in failed (exit ${String(exitCode)}).`,
          );
        }

        const probed = await probeSessionCatalog(probe.executablePath, signal);
        await writeStoredCatalog(
          {
            models: probed.models.length > 0 ? probed.models : [...FALLBACK_ANTIGRAVITY_MODELS],
            authenticated: true,
            updatedAt: new Date().toISOString(),
          },
          signal,
        );
        await usageReader.read({
          executablePath: probe.executablePath,
          version: probe.version,
          force: true,
          signal,
        });
      } finally {
        signal.removeEventListener("abort", onAbort);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGTERM");
        }
      }
    },

    async logout(signal) {
      const probe = await getExecutable(signal);
      if (probe.available && probe.executablePath !== undefined) {
        const client = new AcpClient({
          command: probe.executablePath,
          args: ["acp"],
          cwd: os.homedir(),
          env: buildAntigravityEnv(baseEnv, { headlessAuth: true }),
        });
        try {
          await client.request(
            "initialize",
            {
              protocolVersion: ACP_PROTOCOL_VERSION,
              clientInfo: { name: "nyte", title: "Nyte", version: VERSION },
              clientCapabilities: {
                fs: { readTextFile: false, writeTextFile: false },
                terminal: false,
              },
            },
            { timeoutMs: ACP_STARTUP_TIMEOUT_MS, signal },
          );
          await client.request("logout", {}, { timeoutMs: 15_000, signal }).catch(() => undefined);
        } finally {
          await client.close();
        }
      }

      usageReader.clear();
      await writeStoredCatalog(
        {
          models: cachedCatalog?.models ?? [...FALLBACK_ANTIGRAVITY_MODELS],
          authenticated: false,
          updatedAt: new Date().toISOString(),
        },
        signal,
      );
    },
  };
}
