import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";

export interface CallbackResponse {
  readonly code: string;
  readonly state: string;
}

interface Pending {
  readonly resolve: (response: CallbackResponse) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly path: string | undefined;
}

interface Page {
  readonly ok: boolean;
  readonly message?: string;
  readonly details?: string;
}

function plainText(page: Page): string {
  if (page.ok) return "Authorization complete. You may close this window.";

  return page.details ? `${page.message ?? ""}\n\n${page.details}` : (page.message ?? "");
}

/** A loopback server the browser is redirected to at the end of a sign-in. */
export class OAuthCallbackServer {
  readonly redirectUrl: string;
  private readonly server: Server;
  private readonly paths: readonly string[];
  private readonly timeoutMs: number;
  private readonly pending = new Map<string, Pending>();

  private constructor(
    server: Server,
    redirectUrl: string,
    paths: readonly string[],
    timeoutMs: number,
  ) {
    this.server = server;
    this.redirectUrl = redirectUrl;
    this.paths = paths;
    this.timeoutMs = timeoutMs;
  }

  static async listen(
    options: {
      readonly host?: string;
      readonly redirectHost?: string;
      readonly path?: string;
      readonly port?: number;
      readonly timeoutMs?: number;
    } = {},
  ): Promise<OAuthCallbackServer> {
    const host = options.host ?? "127.0.0.1";
    const redirectHost = options.redirectHost ?? host;
    const path = options.path ?? "/callback";
    const server = createServer();

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port ?? 0, host, () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address();

    if (!address || typeof address === "string") {
      throw new Error("OAuth callback server did not bind to TCP");
    }

    const instance = new OAuthCallbackServer(
      server,
      `http://${redirectHost.includes(":") ? `[${redirectHost}]` : redirectHost}:${String(address.port)}${path}`,
      [path],
      options.timeoutMs ?? 5 * 60_000,
    );

    server.on("request", (request, response) => instance.handle(request.url ?? "/", response));

    return instance;
  }

  /**
   * Wait for the authorization response with `state`. With `path`, a response on another path
   * fails, so a server-specific redirect URI can tell authorization servers apart (RFC 9700
   * section 4.4.2.2).
   */
  waitForCallback(state: string, path?: string): Promise<CallbackResponse> {
    if (this.pending.has(state)) throw new Error("OAuth state is already pending");

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(state);
        reject(new Error("OAuth callback timed out"));
      }, this.timeoutMs);

      this.pending.set(state, { resolve, reject, timer, path });
    });
  }

  async close(): Promise<void> {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("OAuth callback server closed"));
    }
    this.pending.clear();
    const closed = new Promise<void>((resolve, reject) => {
      this.server.close((error) => (error ? reject(error) : resolve()));
    });

    this.server.closeAllConnections();
    await closed;
  }

  private reply(response: ServerResponse, status: number, page: Page): void {
    response
      .writeHead(status, { "content-type": "text/plain; charset=utf-8" })
      .end(plainText(page));
  }

  private handle(rawUrl: string, response: ServerResponse): void {
    const url = new URL(rawUrl, this.redirectUrl);

    if (!this.paths.includes(url.pathname)) {
      this.reply(response, 404, { ok: false, message: "Not found" });

      return;
    }

    const state = url.searchParams.get("state");
    const pending = state ? this.pending.get(state) : undefined;

    if (!state || !pending) {
      this.reply(response, 400, { ok: false, message: "Invalid or expired OAuth state" });

      return;
    }

    clearTimeout(pending.timer);
    this.pending.delete(state);

    if (pending.path !== undefined && url.pathname !== pending.path) {
      pending.reject(new Error("The authorization response arrived on another redirect URI"));
      this.reply(response, 400, { ok: false, message: "Unexpected redirect URI" });

      return;
    }

    const error = url.searchParams.get("error");

    if (error) {
      const description = url.searchParams.get("error_description") ?? error;

      pending.reject(new Error(description));
      this.reply(response, 200, {
        ok: false,
        message: "Authorization failed. You may close this window.",
        details: description,
      });

      return;
    }

    const code = url.searchParams.get("code");

    if (!code) {
      pending.reject(new Error("OAuth callback did not include an authorization code"));
      this.reply(response, 400, { ok: false, message: "Missing authorization code" });

      return;
    }

    pending.resolve({ code, state });
    this.reply(response, 200, { ok: true });
  }
}
