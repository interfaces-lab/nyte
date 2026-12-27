import { forwardPort, forwardTarget, localUrl } from "./port-forward.ts";
import type { ForwardLink, LoopbackPort, PortForward } from "./port-forward.ts";

/** A loopback link as this phone loads it, or the port nothing on the computer answers on. */
export type ForwardedLink =
  | { readonly kind: "open"; readonly url: string }
  | { readonly kind: "closed"; readonly port: number };

/** The forwards one connection to a computer holds: one for each address and port, listening until `close`. */
export interface Forwards {
  open(url: string): Promise<ForwardedLink>;
  close(): void;
}

/** Forwards that listen once for each address and port, so a link always loads from the same address on this phone. */
export function createForwards(link: ForwardLink, listener: () => LoopbackPort): Forwards {
  const held = new Map<string, Promise<PortForward>>();

  return {
    async open(url) {
      const target = forwardTarget(url);

      if (!(await link.answers(target))) return { kind: "closed", port: target.port };

      const key = `${target.host ?? ""}:${String(target.port)}`;
      let forward = held.get(key);

      if (forward === undefined) {
        const drop = (): boolean => held.delete(key);

        forward = forwardPort(target, link, listener(), drop);
        held.set(key, forward);
        forward.catch(drop);
      }

      return { kind: "open", url: localUrl(url, (await forward).port) };
    },
    close() {
      for (const forward of held.values()) {
        forward.then(
          (open) => open.stop(),
          () => undefined,
        );
      }

      held.clear();
    },
  };
}
