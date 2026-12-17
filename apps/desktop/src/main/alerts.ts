import { planAttention, readAlertSettings } from "@nyte-ai/sdk/view";
import type { AttentionSeen } from "@nyte-ai/sdk/view";
import { app, Notification } from "electron";
import type { NotificationConstructorOptions } from "electron";
import { planDock } from "./dock.ts";
import type { ServerSnapshot } from "./server-link.ts";

const KEPT_NOTIFICATIONS = 100;

const shown = new Set<Notification>();

/**
 * Shows a system notification and holds on to it until it is clicked or closed, so its click
 * still reaches `onClick`. It keeps the latest 100.
 */
export function showNotification(
  options: NotificationConstructorOptions,
  onClick: () => void,
): void {
  const notification = new Notification(options);
  const forget = (): void => void shown.delete(notification);

  notification.on("click", () => {
    forget();
    onClick();
  });
  notification.on("close", forget);
  shown.add(notification);
  for (const old of shown) {
    if (shown.size <= KEPT_NOTIFICATIONS) break;
    shown.delete(old);
  }
  notification.show();
}

export interface AlertsOptions {
  /** Whether a Nyte window is focused, which holds back the Dock's bounce and notifications. */
  readonly focused: () => boolean;
  /** Opens the chat a clicked notification names. */
  readonly openChat: (id: string) => void;
}

/**
 * Tells the person, once for all windows, when a chat needs them, fails or is done: the Dock's
 * badge and bounce, and a system notification while no Nyte window is focused, as the server's
 * `notifications.*` settings choose. Nothing is told for what was already so when main first read
 * the server. Each window shows its own toasts.
 */
export class Alerts {
  private readonly options: AlertsOptions;
  private readonly since = Date.now();
  private asks: ReadonlySet<string> | undefined;
  private told: AttentionSeen | undefined;
  private bounce: number | undefined;

  constructor(options: AlertsOptions) {
    this.options = options;
    app.on("browser-window-focus", () => this.stopBounce());
  }

  update(snapshot: ServerSnapshot): void {
    const dock = planDock(snapshot, snapshot.connected ? this.asks : undefined);
    this.asks = snapshot.connected ? dock.seen : undefined;
    app.dock?.setBadge(dock.badge === 0 ? "" : String(dock.badge));

    if (!snapshot.connected) return;
    const attention = planAttention({
      previous: this.told,
      rows: snapshot.rows,
      records: snapshot.records,
      settings: readAlertSettings(snapshot.settings),
      since: this.since,
    });
    this.told = attention.seen;
    if (this.options.focused()) return;

    if (dock.bounce && app.dock !== undefined) {
      this.stopBounce();
      this.bounce = app.dock.bounce("critical");
    }
    if (!Notification.isSupported()) return;
    for (const delivery of attention.deliveries) {
      showNotification(
        { title: delivery.title, body: delivery.body, silent: !delivery.sound },
        () => this.options.openChat(delivery.chat),
      );
    }
  }

  private stopBounce(): void {
    if (this.bounce === undefined) return;
    app.dock?.cancelBounce(this.bounce);
    this.bounce = undefined;
  }
}
