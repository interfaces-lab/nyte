import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdTerminal } from "@nyte-ai/sdk/server";
import { TerminalConnection } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import { DEVICE } from "../ui/device.ts";
import { laneOpener, terminalClient } from "./terminal-transport.ts";

export class TerminalPool {
  private readonly pages = new Map<IdTerminal, TerminalConnection>();
  private readonly previews = new Map<IdTerminal, TerminalConnection>();
  private readonly server: Connection;
  private readonly address: string;

  constructor(server: Connection, address: string) {
    this.server = server;
    this.address = address;
  }

  restarted(id: IdTerminal): void {
    void this.pages.get(id)?.connect();
    void this.previews.get(id)?.connect();
  }

  readonly page = (id: IdTerminal): TerminalConnection =>
    this.held(this.pages, id, terminalClient());

  readonly preview = (id: IdTerminal): TerminalConnection =>
    this.held(this.previews, id, `${terminalClient()}-preview`);

  private held(
    kept: Map<IdTerminal, TerminalConnection>,
    id: IdTerminal,
    client: string,
  ): TerminalConnection {
    const known = kept.get(id);

    if (known !== undefined) return known;
    const made = new TerminalConnection({
      terminal: id,
      server: this.server,
      open: laneOpener(this.address),
      client,
      name: DEVICE,
    });
    kept.set(id, made);

    return made;
  }
}
