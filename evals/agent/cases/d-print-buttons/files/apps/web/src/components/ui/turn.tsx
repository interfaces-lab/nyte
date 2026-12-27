import type { ReactNode } from "react";

export function Turn(props: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      onClick={props.onPress}
      className="grid size-control place-items-center rounded-control bg-surface text-ink shadow-control hover:bg-surface-hover"
    >
      {props.children}
    </button>
  );
}
