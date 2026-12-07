export function DesignMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      viewBox="129.244 129.244 765.513 765.513"
      width={size}
      height={size}
      aria-hidden="true"
      className="design-mark"
    >
      <path d="M337.582 469.626A134.447 134.447 0 1 1 449.341 357.866A83.093 83.093 0 1 0 337.582 469.626ZM501.965 327.015A171.019 171.019 0 1 1 644.125 469.176A105.696 105.696 0 1 0 501.965 327.015ZM644.125 554.824A171.019 171.019 0 1 1 501.965 696.985A105.696 105.696 0 1 0 644.125 554.824ZM449.341 666.134A134.447 134.447 0 1 1 337.582 554.374A83.093 83.093 0 1 0 449.341 666.134Z" />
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
