import { MARK_PATH, MARK_VIEWBOX } from "~/components/brand/mark";

export function DesignMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      viewBox={MARK_VIEWBOX}
      width={size}
      height={size}
      aria-hidden="true"
      className="design-mark"
    >
      <path d={MARK_PATH} />
    </svg>
  );
}

export function DesignWordmark() {
  return (
    <span className="design-wordmark">
      <DesignMark size={20} />
      <span>Nyte Design</span>
    </span>
  );
}
