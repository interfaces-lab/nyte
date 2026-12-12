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

  it("reports progress until it settles, with an unknown total as undefined", async () => {
    const seen: unknown[] = [];
    let listening = 0;
    const { http, made } = host((transfer) => {
      for (const listener of transfer.listeners) {
        listener({ bytes: 10, total: -1 });
        listener({ bytes: 20, total: 40 });
      }
      listening = transfer.listeners.length;
      return Promise.resolve({ status: 200, headers: {}, body: json({}) });
    });

    await http.upload(url, "file:///tmp/a.png", { onProgress: (progress) => seen.push(progress) });

    expect(listening).toBe(1);
    expect(seen).toEqual([
      { bytes: 10, total: undefined },
      { bytes: 20, total: 40 },
    ]);
    expect(made[0]?.listeners).toEqual([]);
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

  it("names the status when the refusal has no JSON body", async () => {
    const { http } = answering({
      status: 502,
      headers: {},
      body: new TextEncoder().encode("Bad Gateway"),
    });

    await expect(http.upload(url, "file:///tmp/a.png")).rejects.toMatchObject({
      status: 502,
      code: undefined,
      message: "The server answered 502.",
    });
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

  it("starts nothing when the signal is already aborted", async () => {
    const { http, made } = answering({ status: 200, headers: {} });
    const controller = new AbortController();
    controller.abort();

    await expect(
      http.upload(url, "file:///tmp/a.png", { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(made).toEqual([]);
  });

  it("passes a native failure through", async () => {
    const { http } = host(() =>
      Promise.reject(new Error("Nyte's own device isn't on the tailnet yet.")),
    );

    await expect(http.upload(url, "file:///tmp/a.png")).rejects.toThrow("isn't on the tailnet yet");
  });
});

describe("download", () => {
  const image = "https://nyte.tail1234.ts.net/api/attachments?chat=chat_1&path=%2Fsrv%2Fa.png";

  it("GETs into a cache file unless given a destination", async () => {
    const { http, made } = answering({
      status: 200,
      headers: { "content-type": "image/png" },
      uri: "file:///caches/tailnet/x.png",
    });

    const cached = await http.download(image);
    await http.download(image, {
      destination: "file:///docs/a.png",
      headers: { Range: "bytes=0-" },
    });

    expect(cached).toEqual({
      status: 200,
      headers: { "content-type": "image/png" },
      uri: "file:///caches/tailnet/x.png",
    });
    expect(made.map((transfer) => transfer.calls[0])).toEqual([
      { method: "download", args: [image, {}, null] },
      { method: "download", args: [image, { Range: "bytes=0-" }, "file:///docs/a.png"] },
    ]);
  });

  it("throws the refusal a 404 carries instead of a file", async () => {
    const { http } = answering({
      status: 404,
      headers: {},
      body: json({ code: "not_found", message: "no such file" }),
    });

    await expect(http.download(image)).rejects.toMatchObject({ status: 404, code: "not_found" });
  });
});

describe("fetch", () => {
  const file = "https://nyte.tail1234.ts.net/api/files?folder=%2Fw&path=a.png";

  it("GETs bytes in memory by default", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const { http, made } = answering({ status: 200, headers: {}, body: png });

    const answer = await http.fetch(file);

    expect(answer.body).toEqual(png);
    expect(made[0]?.calls[0]?.args).toEqual([file, "GET", {}, null]);
  });

  it("encodes a string body as UTF-8", async () => {
    const { http, made } = answering({ status: 204, headers: {} });

    const answer = await http.fetch(file, { method: "PUT", body: "héllo" });

    expect(answer.text()).toBe("");
    expect(made[0]?.calls[0]?.args[3]).toEqual(new TextEncoder().encode("héllo"));
  });
});
