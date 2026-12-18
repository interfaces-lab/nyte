/** What `holdSingleInstance` needs of Electron's `app`. */
export interface InstanceLock {
  requestSingleInstanceLock(): boolean;
  exit(exitCode?: number): void;
  on(event: "second-instance", listener: () => void): unknown;
}

/**
 * Keeps one copy of the app per user data folder. A second copy leaves at once, before it starts
 * its proxy: it would find the window port taken, move to another, and the windows' origin, with
 * their storage, would move with it. The first copy hears it and comes forward with `focus`.
 * Answers whether this copy is the one that stays.
 */
export function holdSingleInstance(app: InstanceLock, focus: () => void): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.exit(0);

    return false;
  }
  app.on("second-instance", focus);

  return true;
}
