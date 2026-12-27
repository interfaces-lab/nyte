import { describe, expect, it } from "vitest";
import { createForwards } from "../src/computers/forwards.ts";
import { FakeListener, linkTo, settle } from "./fake-forward.ts";

function phone(prepare: (listener: FakeListener) => void = () => undefined) {
  const listeners: FakeListener[] = [];
  const link = linkTo();
  const forwards = createForwards(link, () => {
    const listener = new FakeListener();

    prepare(listener);
    listeners.push(listener);

    return listener;
  });

  return { forwards, listeners, link };
}

describe("a computer's forwards", () => {
  it("listen once for each port, however often its links open", async () => {
    const { forwards, listeners } = phone();

    const both = await Promise.all([
      forwards.open("http://localhost:3000/"),
      forwards.open("http://localhost:3000/docs"),
    ]);
    const other = await forwards.open("http://localhost:8000/");

    expect([...both, other]).toEqual([
      { kind: "open", url: "http://localhost:3000/" },
      { kind: "open", url: "http://localhost:3000/docs" },
      { kind: "open", url: "http://localhost:8000/" },
    ]);
    expect(listeners.map((listener) => listener.listened)).toEqual([[3000], [8000]]);
  });

  it("keep each address of a port apart, so a page's connections never move to another program", async () => {
    const { forwards, listeners, link } = phone((listener) => {
      if (listeners.length > 0) listener.taken.add(5000);
    });

    const [name, address] = await Promise.all([
      forwards.open("http://localhost:5000/"),
      forwards.open("http://127.0.0.1:5000/"),
    ]);

    listeners[0]?.connect();
    listeners[1]?.connect();
    await settle();

    expect(name).toEqual({ kind: "open", url: "http://localhost:5000/" });
    expect(address).toEqual({ kind: "open", url: "http://127.0.0.1:49152/" });
    expect(link.asked).toEqual([{ port: 5000 }, { port: 5000, host: "127.0.0.1" }]);
  });

  it("say a port is closed when nothing on the computer answers on it, and listen for nothing", async () => {
    const { forwards, listeners, link } = phone();

    link.answering = false;

    expect(await forwards.open("http://localhost:3000/")).toEqual({ kind: "closed", port: 3000 });
    expect(listeners).toHaveLength(0);
  });

  it("try again for a port that couldn't listen", async () => {
    let busy = true;
    const { forwards, listeners } = phone((listener) => {
      if (busy) listener.taken.add(3000).add(0);
    });

    await expect(forwards.open("http://localhost:3000/")).rejects.toThrow("Address already in use");
    busy = false;

    expect((await forwards.open("http://localhost:3000/")).kind).toBe("open");
    expect(listeners).toHaveLength(2);
  });

  it("listen anew for a port whose listener was lost", async () => {
    const { forwards, listeners } = phone();

    await forwards.open("http://localhost:3000/");
    listeners[0]?.taken.add(3000);
    listeners[0]?.kill();
    await settle();
    await forwards.open("http://localhost:3000/");

    expect(listeners).toHaveLength(2);
  });

  it("stop every listener when the connection closes, one still starting too", async () => {
    const { forwards, listeners } = phone();

    await forwards.open("http://localhost:3000/");
    const starting = forwards.open("http://localhost:8000/");

    await settle();
    forwards.close();
    await starting;

    expect(listeners.map((listener) => listener.stopped)).toEqual([true, true]);
  });
});
