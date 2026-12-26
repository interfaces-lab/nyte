export const Platform = { OS: "ios", isPad: false } as const;

const changes = new Set<(state: string) => void>();

export const AppState = {
  currentState: "active",
  addEventListener(_event: "change", listener: (state: string) => void) {
    changes.add(listener);

    return { remove: () => void changes.delete(listener) };
  },
};

export function returnToApp(): void {
  for (const listener of changes) listener("active");
}
