import { describe, expect, it } from "vitest";
import type { TailnetAnswer } from "../modules/nyte-tailscale/src/nyte-tailscale.ts";
import { TailnetHttpError, makeTailnetHttp } from "../modules/nyte-tailscale/src/tailnet-http.ts";
import type { NativeTransfer } from "../modules/nyte-tailscale/src/tailnet-http.ts";

interface Call {
  readonly method: string;
  readonly args: readonly unknown[];
}
type Listener = (event: { readonly bytes: number; readonly total: number }) => void;

class FakeTransfer implements NativeTransfer {
  readonly calls: Call[] = [];
  listeners: Listener[] = [];
  cancelled = false;
  released = false;
  reject: ((error: Error) => void) | undefined;

  private readonly answer: (transfer: FakeTransfer) => Promise<TailnetAnswer>;

  constructor(answer: (transfer: FakeTransfer) => Promise<TailnetAnswer>) {
    this.answer = answer;
  }

  fetch(...args: unknown[]): Promise<TailnetAnswer> {
    return this.run("fetch", args);
  }

  upload(...args: unknown[]): Promise<TailnetAnswer> {
    return this.run("upload", args);
  }

  download(...args: unknown[]): Promise<TailnetAnswer> {
    return this.run("download", args);
  }

  cancel(): void {
    this.cancelled = true;
    this.reject?.(new Error("The request was cancelled."));
  }

  release(): void {
    this.released = true;
  }

  addListener(_event: "progress", listener: Listener): { remove(): void } {
    this.listeners.push(listener);
    return {
      remove: () => {
        this.listeners = this.listeners.filter((other) => other !== listener);
      },
    };
  }

  private run(method: string, args: unknown[]): Promise<TailnetAnswer> {
    this.calls.push({ method, args });
    return this.answer(this);
  }
}

function host(answer: (transfer: FakeTransfer) => Promise<TailnetAnswer>) {
  const made: FakeTransfer[] = [];
  const http = makeTailnetHttp(() => {
    const transfer = new FakeTransfer(answer);
    made.push(transfer);
    return transfer;
  });
  return { http, made };
}

const answering = (answer: TailnetAnswer) => host(() => Promise.resolve(answer));

const json = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));
const url = "https://nyte.tail1234.ts.net/api/attachments?chat=chat_1&id=x&name=a.png";

describe("upload", () => {
  it("PUTs the file through the native transfer and answers the host's JSON", async () => {
    const landed = { path: "/srv/a.png", name: "a.png", mime: "image/png", size: 3 };
    const { http, made } = answering({
      status: 200,
      headers: { "content-type": "application/json" },
      body: json(landed),
    });

    const answer = await http.upload(url, "file:///tmp/a.png", {
      headers: { "Content-Type": "image/png" },
    });

    expect(answer.json()).toEqual(landed);
    expect(answer.headers["content-type"]).toBe("application/json");
    expect(made[0]?.calls).toEqual([
      {
        method: "upload",
        args: [url, "PUT", { "Content-Type": "image/png" }, "file:///tmp/a.png"],
      },
    ]);
    expect(made[0]?.released).toBe(true);
  });

  it("throws the host's refusal with its status, code and message", async () => {
    const { http, made } = answering({
      status: 413,
      headers: {},
      body: json({ code: "bad_request", message: "an upload may be up to 100 MB" }),
    });

    const refused = await http.upload(url, "file:///tmp/big.bin").catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(TailnetHttpError);
    expect(refused).toMatchObject({
      status: 413,
      code: "bad_request",
      message: "an upload may be up to 100 MB",
    });
    expect(made[0]?.released).toBe(true);
  });

  it("cancels the native transfer when aborted, and throws the signal's reason", async () => {
    const { http, made } = host(
      (transfer) =>
        new Promise((_, reject) => {
          transfer.reject = reject;
        }),
    );
    const controller = new AbortController();
    const reason = new Error("removed from the composer");

    const running = http.upload(url, "file:///tmp/a.png", { signal: controller.signal });
    controller.abort(reason);

    await expect(running).rejects.toBe(reason);
    expect(made[0]?.cancelled).toBe(true);
    expect(made[0]?.released).toBe(true);
  });
});
