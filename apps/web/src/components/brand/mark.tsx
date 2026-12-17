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
