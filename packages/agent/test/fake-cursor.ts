import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";
import { parseJson, strings } from "../src/read.ts";
import type { Json } from "../src/read.ts";
import { tempFolder } from "./agents.ts";

export const CATALOG_MODELS = [
  {
    id: "grok-5",
    displayName: "Grok 5",
    parameters: [
      { id: "effort", values: [{ value: "low" }, { value: "medium" }, { value: "high" }] },
      { id: "fast", values: [{ value: "false" }, { value: "true" }] },
      { id: "context", values: [{ value: "200k" }, { value: "1m" }] },
    ],
    variants: [
      {
        displayName: "Grok 5",
        isDefault: true,
        params: [
          { id: "effort", value: "medium" },
          { id: "context", value: "200k" },
        ],
      },
    ],
  },
  { id: "composer-2", displayName: "Composer 2" },
];

const FAKE_NPM = fileURLToPath(new URL("fixtures/fake-npm.mjs", import.meta.url));

/** A home with a fake npm on its PATH that installs the fake `@cursor/sdk`, and what each was asked. */
export function cursorMachine() {
  const home = tempFolder();
  const bin = path.join(home, "bin");
  const npmLog = path.join(home, "npm.log");
  const sdkLog = path.join(home, "sdk.log");

  mkdirSync(bin);
  writeFileSync(
    path.join(bin, "npm"),
    `#!/bin/sh\nexec '${process.execPath}' '${FAKE_NPM}' "$@"\n`,
  );
  chmodSync(path.join(bin, "npm"), 0o755);

  return {
    home,
    folder: path.join(home, ".nyte", "agent", "grok-build"),
    env: {
      HOME: home,
      PATH: `${bin}:/usr/bin:/bin`,
      FAKE_NPM_LOG: npmLog,
      FAKE_CURSOR_LOG: sdkLog,
    } satisfies NodeJS.ProcessEnv,
    npmCalls: (): string[][] => readLines(npmLog).map((entry) => strings(entry["args"])),
    sdkCalls: (call?: string): Json[] =>
      readLines(sdkLog).filter((entry) => call === undefined || entry["call"] === call),
  };
}

export type CursorMachine = ReturnType<typeof cursorMachine>;

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

/** A stand-in for Grok Build's account routes, which the catalog and usage reads reach through CURSOR_BACKEND_URL and CURSOR_API_ENDPOINT. */
export async function cursorBackend() {
  const answers = new Map<string, Answer>([
    [
      "/v1/me",
      {
        status: 200,
        body: { apiKeyName: "laptop", userEmail: "owner@example.com", createdAt: "2026-01-01" },
      },
    ],
    ["/v1/models", { status: 200, body: { items: CATALOG_MODELS } }],
    ["/auth/exchange_user_api_key", { status: 200, body: { accessToken: "access-token" } }],
    [
      "/aiserver.v1.DashboardService/GetCurrentPeriodUsage",
      {
        status: 200,
        body: {
          billingCycleStart: "1790000000000",
          billingCycleEnd: "1792592000000",
          planUsage: { totalPercentUsed: 42, autoPercentUsed: 30, apiPercentUsed: 120 },
        },
      },
    ],
  ]);
  const requests: { readonly path: string; readonly authorization: string | undefined }[] = [];
  const server = createServer((request, response) => {
    const route = new URL(request.url ?? "/", "http://localhost").pathname;
    const answer = answers.get(route) ?? { status: 404, body: { error: { message: "no route" } } };

    requests.push({ path: route, authorization: request.headers.authorization });
    request.resume();
    response.writeHead(answer.status, { "content-type": "application/json" });
    response.end(JSON.stringify(answer.body));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;

  return {
    env: { CURSOR_BACKEND_URL: url, CURSOR_API_ENDPOINT: url },
    requests,
    answer: (route: string, status: number, body: unknown) => answers.set(route, { status, body }),
  };
}

function readLines(file: string): Json[] {
  return existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .flatMap((line): Json[] => {
          const entry = parseJson(line);

          return entry === undefined ? [] : [entry];
        })
    : [];
}
