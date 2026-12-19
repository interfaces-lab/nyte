import { planAttention, readAlertSettings } from "@nyte-ai/sdk/view";
import type { AttentionSeen } from "@nyte-ai/sdk/view";
import { app, Notification } from "electron";
import type { NotificationConstructorOptions } from "electron";
import { planDock } from "./dock.ts";
import type { ServerSnapshot } from "./server-link.ts";

const KEPT_NOTIFICATIONS = 100;

const shown = new Set<Notification>();

/**
 * Shows a system notification and calls `onClick` when the person clicks it. Electron drops a
 * notification's click handler once the object is garbage collected, so each one is held until it
 * is clicked or closed. Only the latest 100 are held.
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

/** What {@link Alerts} needs from the rest of the main process. */
export interface AlertsOptions {
  /**
   * Reports whether a Nyte window is focused. While one is, the Dock doesn't bounce and no
   * notification shows.
   */
  readonly focused: () => boolean;
  /** Opens the chat with this ID, when the person clicks its notification. */
  readonly openChat: (id: string) => void;
}

/**
 * Tells the person when a chat needs them, fails or finishes. It runs once for the whole app, not
 * per window. It sets the Dock badge, and while no Nyte window is focused it bounces the Dock and
 * shows system notifications. The server's `notifications.*` settings turn each of these on or
 * off. Chats that already needed the person when the main process first connected raise nothing.
 * Toasts inside the app are each window's own job.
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

  /**
   * Brings the Dock and notifications up to date with `snapshot`. Call it with every snapshot the
   * server link publishes. While disconnected it clears the badge and raises nothing.
   */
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
