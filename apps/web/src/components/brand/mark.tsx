export function NyteWordmark({ size = 18 }: { size?: number }) {
  return (
    <span
      style={{ "--mark-size": `${size}px` }}
      className="inline-flex items-center text-(length:--mark-size) leading-none font-semibold tracking-mark"
    >
      Nyte
    </span>
  );
}

export const MARK_VIEWBOX = "129.244 129.244 765.513 765.513";

export const MARK_PATH =
  "M337.582 469.626A134.447 134.447 0 1 1 449.341 357.866A83.093 83.093 0 1 0 337.582 469.626ZM501.965 327.015A171.019 171.019 0 1 1 644.125 469.176A105.696 105.696 0 1 0 501.965 327.015ZM644.125 554.824A171.019 171.019 0 1 1 501.965 696.985A105.696 105.696 0 1 0 644.125 554.824ZM449.341 666.134A134.447 134.447 0 1 1 337.582 554.374A83.093 83.093 0 1 0 449.341 666.134Z";

export function NyteMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox={MARK_VIEWBOX} fill="currentColor" className={className}>
      <path d={MARK_PATH} />
    </svg>
  );
}
