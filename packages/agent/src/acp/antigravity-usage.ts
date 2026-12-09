import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ModelsLimits, ModelsWindow } from "@nyte-ai/sdk/server";
import {
  ANTIGRAVITY_USAGE_MIN_VERSION,
  buildAntigravityEnv,
  versionAtLeast,
} from "./antigravity-install.ts";
import { readNumber, readRecord, readString } from "./protocol.ts";

const execFileAsync = promisify(execFile);

const USAGE_TIMEOUT_MS = 30_000;
const USAGE_THROTTLE_MS = 5 * 60 * 1000;

const WINDOWS: Readonly<Record<string, { readonly label: string; readonly minutes: number }>> = {
  "5h": { label: "5-hour", minutes: 5 * 60 },
  weekly: { label: "Weekly", minutes: 7 * 24 * 60 },
};

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function parseAntigravityUsageJson(
  stdout: string,
  observedAt: number,
): ModelsLimits | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return undefined;
  }

  const root = readRecord(parsed);
  if (root === undefined || root.status !== "SUCCESS") return undefined;
  const command = readRecord(root.command);
  if (command?.name !== "usage") return undefined;
  const data = readRecord(command.data);
  if (!Array.isArray(data?.groups)) return undefined;

  const windows: ModelsWindow[] = [];

  for (const groupRaw of data.groups) {
    const group = readRecord(groupRaw);
    if (group === undefined || !Array.isArray(group.buckets)) continue;
    const groupName = readString(group.name)?.trim() || "Antigravity";
    for (const bucketRaw of group.buckets) {
      const bucket = readRecord(bucketRaw);
      if (bucket === undefined) continue;
      const id = readString(bucket.id);
      const fraction = readNumber(bucket.remaining_fraction);
      if (id === undefined || fraction === undefined) continue;

      const windowKey = readString(bucket.window) ?? "";
      const known = WINDOWS[windowKey];
      const bucketName = readString(bucket.name)?.trim() || "Quota";
      const resetRaw = readString(bucket.reset_time);
      const resetMs = resetRaw !== undefined ? Date.parse(resetRaw) : Number.NaN;
      const resetsAt = !Number.isNaN(resetMs) && resetMs > 0 ? resetMs : undefined;

      windows.push({
        id,
        label: `${groupName} · ${known?.label ?? bucketName}`,
        used_percent: clampPercent((1 - fraction) * 100),
        resets_at: resetsAt,
        window_minutes: known?.minutes,
      });
    }
  }

  if (windows.length === 0) return undefined;

  return {
    observed_at: observedAt,
    windows,
  };
}

export interface AntigravityUsageReader {
  read(options: {
    readonly executablePath: string;
    readonly version?: string;
    readonly force?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<ModelsLimits | undefined>;
  clear(): void;
}

export function createAntigravityUsageReader(
  baseEnv: NodeJS.ProcessEnv = process.env,
): AntigravityUsageReader {
  let lastReadAt = 0;
  let lastLimits: ModelsLimits | undefined;
  let inflight: Promise<ModelsLimits | undefined> | undefined;

  return {
    async read({ executablePath, version, force, signal }) {
      if (version !== undefined && !versionAtLeast(version, ANTIGRAVITY_USAGE_MIN_VERSION)) {
        return undefined;
      }

      const now = Date.now();
      if (!force && lastLimits !== undefined && now - lastReadAt < USAGE_THROTTLE_MS) {
        return lastLimits;
      }

      if (inflight !== undefined) return inflight;

      inflight = (async () => {
        try {
          const env = buildAntigravityEnv(baseEnv);
          const { stdout } = await execFileAsync(executablePath, ["usage", "--json"], {
            env,
            timeout: USAGE_TIMEOUT_MS,
            maxBuffer: 256 * 1024,
            signal,
          });
          const limits = parseAntigravityUsageJson(stdout, Date.now());
          if (limits !== undefined) {
            lastLimits = limits;
            lastReadAt = Date.now();
          }
          return limits;
        } catch {
          return lastLimits;
        } finally {
          inflight = undefined;
        }
      })();

      return inflight;
    },

    clear() {
      lastReadAt = 0;
      lastLimits = undefined;
    },
  };
}
