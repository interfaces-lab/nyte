import { app } from "electron";
import { planDock } from "./dock.ts";
import type { ServerSnapshot } from "./server-link.ts";

export class Alerts {
  private readonly focused: () => boolean;
  private seen: ReadonlySet<string> | undefined;
  private bounce: number | undefined;

  constructor(focused: () => boolean) {
    this.focused = focused;
    app.on("browser-window-focus", () => this.stopBounce());
  }

  update(snapshot: ServerSnapshot): void {
    const plan = planDock(snapshot, snapshot.connected ? this.seen : undefined);
    this.seen = snapshot.connected ? plan.seen : undefined;
    this.badge(plan.badge);

    if (!plan.bounce || this.focused() || app.dock === undefined) return;
    this.stopBounce();
    this.bounce = app.dock.bounce("critical");
  }

  badge(count: number): void {
    app.dock?.setBadge(count === 0 ? "" : String(count));
  }

  private stopBounce(): void {
    if (this.bounce === undefined) return;
    app.dock?.cancelBounce(this.bounce);
    this.bounce = undefined;
  }
}
