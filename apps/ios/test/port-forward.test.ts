import { describe, expect, it } from "vitest";
import { forwardPort, forwardTarget, localUrl } from "../src/computers/port-forward.ts";
import type { ForwardLink, PortForward } from "../src/computers/port-forward.ts";
import { ACK, DATA, END, FakeData, FakeListener, linkTo, settle } from "./fake-forward.ts";

const PORT_3000 = { port: 3000 };

const never = (): void => undefined;

const forward = (link: ForwardLink, listener = new FakeListener()): Promise<PortForward> =>
  forwardPort(PORT_3000, link, listener, never);

describe("a loopback link", () => {
  it("names the port and the address the computer connects to", () => {
    expect(forwardTarget("http://localhost:5173/app")).toEqual({ port: 5173 });
    expect(forwardTarget("http://app.localhost:5173/")).toEqual({ port: 5173 });
    expect(forwardTarget("https://LOCALHOST/")).toEqual({ port: 443 });
    expect(forwardTarget("http://localhost")).toEqual({ port: 80 });
    expect(forwardTarget("http://127.0.0.1:5000/")).toEqual({ port: 5000, host: "127.0.0.1" });
    expect(forwardTarget("http://127.0.0.2:5000/")).toEqual({ port: 5000, host: "127.0.0.2" });
    expect(forwardTarget("http://0.0.0.0:8000/")).toEqual({ port: 8000, host: "127.0.0.1" });
    expect(forwardTarget("http://[::1]:8000/")).toEqual({ port: 8000, host: "::1" });
    expect(forwardTarget("http://[::]:8000/")).toEqual({ port: 8000, host: "::1" });
  });

  it("moves to the port on this phone", () => {
    expect(localUrl("http://127.0.0.1:3000/a?b=1#c", 49_152)).toBe(
      "http://127.0.0.1:49152/a?b=1#c",
    );
    expect(localUrl("http://[::1]/", 80)).toBe("http://localhost:80/");
    expect(localUrl("http://app.localhost:3000/", 3000)).toBe("http://localhost:3000/");
  });
});

describe("a forward's listener", () => {
  it("takes the computer's own port when it is free here, and any port when it isn't", async () => {
    const busy = new FakeListener();

    busy.taken.add(3000);

    expect((await forward(linkTo())).port).toBe(3000);
    expect((await forward(linkTo(), busy)).port).toBe(49_152);
  });

  it("stops when no port here can listen", async () => {
    const listener = new FakeListener();

    listener.taken.add(3000).add(0);

    await expect(forward(linkTo(), listener)).rejects.toThrow("Address already in use");
    expect(listener.stopped).toBe(true);
  });

  it("listens again on the same port after iOS closes it", async () => {
    const listener = new FakeListener();

    listener.taken.add(3000);
    await forward(linkTo(), listener);
    listener.kill();
    await settle();

    expect(listener.listened).toEqual([3000, 0, 49_152]);
    expect(listener.stopped).toBe(false);
  });

  it("says it is lost when it can't listen again", async () => {
    const listener = new FakeListener();
    let lost = false;

    await forwardPort(PORT_3000, linkTo(), listener, () => (lost = true));
    listener.taken.add(3000);
    listener.kill();
    await settle();

    expect(lost).toBe(true);
    expect(listener.stopped).toBe(true);
  });

  it("stays stopped when iOS closes it afterwards", async () => {
    const listener = new FakeListener();

    (await forward(linkTo(), listener)).stop();
    listener.kill();

    expect(listener.listened).toEqual([3000]);
  });
});

describe("a browser's connection", () => {
  it("is carried to the computer's port and back", async () => {
    const listener = new FakeListener();
    const link = linkTo();

    await forward(link, listener);
    const browser = listener.connect(Uint8Array.of(1, 2, 3));

    await settle();
    const [socket] = link.sockets;

    expect(link.asked).toEqual([PORT_3000]);
    expect(socket?.data()).toEqual([1, 2, 3]);

    socket?.deliver(Uint8Array.of(DATA, 9, 8));
    await settle();
    expect(browser.received).toEqual([9, 8]);

    listener.send(browser, null);
    await settle();
    expect(socket?.frames.at(-1)).toEqual(Uint8Array.of(END));

    socket?.deliver(Uint8Array.of(END));
    await settle();
    expect(browser.ended).toBe(true);
    expect(socket?.closedWith).toBe(1000);
    expect(browser.closed).toBe("closed");
  });

  it("acknowledges what reached the browser so the computer keeps sending", async () => {
    const listener = new FakeListener();
    const link = linkTo();

    await forward(link, listener);
    const browser = listener.connect();

    await settle();
    const chunk = new Uint8Array(1 + (64 << 10));

    chunk[0] = DATA;
    for (let i = 0; i < 9; i++) link.sockets[0]?.deliver(chunk);
    await settle();

    expect(browser.received).toHaveLength(9 * (64 << 10));
    expect(link.sockets[0]?.frames.some((frame) => frame[0] === ACK)).toBe(true);
  });

  it("resets the computer's stream when it breaks", async () => {
    const listener = new FakeListener();
    const link = linkTo();

    await forward(link, listener);
    listener.connect();
    await settle();
    listener.close(1, true);
    await settle();

    expect(link.sockets[0]?.closedWith).toBe(4012);
  });

  it("is reset when the computer can't connect to the port, or gives no ticket", async () => {
    const refused = new FakeListener();
    const unreachable = new FakeListener();

    await forward(
      linkTo(() => new FakeData("refusing")),
      refused,
    );
    await forward(
      { ...linkTo(), ticket: () => Promise.reject(new Error("Couldn't reach the Nyte server.")) },
      unreachable,
    );
    const browsers = [refused.connect(), unreachable.connect()];

    await settle();

    expect(browsers.map((browser) => browser.closed)).toEqual(["reset", "reset"]);
  });
});
