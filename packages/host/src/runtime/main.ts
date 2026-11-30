import { Console } from "node:console";
import { homedir } from "node:os";
import process from "node:process";
import { nodeImages } from "../images/node.ts";
import type { NodeImagesOptions } from "../images/node.ts";
import { serverPty } from "../local/process/server-pty.ts";
import { openHost } from "../open.ts";
import { completeShellEnvironment } from "../shell-env.ts";
import { UsageScanWorker } from "../usage/scan-worker.ts";
import { serveRuntime } from "./serve.ts";

// WARNING: stdout carries only the server's IPC, so the kernel must log to stderr.
const stderrConsole = new Console({ stdout: process.stderr, stderr: process.stderr });

/** Serves the host over stdio to `nyte server`. Each app passes the image and usage workers and the wasm it bundles, because a bundle cannot resolve them from `node_modules`. */
export async function runHost(
  options: { readonly images?: NodeImagesOptions; readonly usageWorker?: string | URL } = {},
): Promise<void> {
  Object.assign(globalThis.console, stderrConsole);
  void completeShellEnvironment();
  const usage = new UsageScanWorker(homedir(), options.usageWorker);

  const host = await serveRuntime(
    { input: process.stdin, output: process.stdout },
    (server) => openHost({ pty: serverPty(server), images: nodeImages(options.images) }),
    usage,
  );

  await host.close();
  await usage.close();
}
