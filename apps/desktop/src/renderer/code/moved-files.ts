type Followed = (from: string, to: string) => void;

const listeners = new Set<Followed>();

/** Files that moved under this window's open documents, whoever moved them. */
export const movedFiles = {
  tell: (from: string, to: string): void => {
    for (const listener of listeners) listener(from, to);
  },
  subscribe: (listener: Followed): (() => void) => {
    listeners.add(listener);

    return () => listeners.delete(listener);
  },
};
