"use client";

import { useState } from "react";

type Print = { src: string; alt: string; width: number; height: number };

export function Prints(props: { prints: readonly Print[]; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const print = props.prints[index];
  if (!print) return null;

  return (
    <div className="fixed inset-0 grid place-items-center bg-black/80 p-[22px]">
      <figure className="relative max-w-[min(92vw,1180px)] shadow-print">
        <img src={print.src} alt={print.alt} className="max-h-[78vh] rounded-[6px]" />
        <figcaption className="mt-[14px] text-[13px] text-white/70">{print.alt}</figcaption>
      </figure>

      <button
        type="button"
        onClick={props.onClose}
        className="absolute top-[18px] right-[18px] rounded-[10px] bg-white px-[11px] py-[5px] text-[12px] text-black"
      >
        Esc
      </button>

      <button
        type="button"
        disabled={index === 0}
        onClick={() => setIndex(index - 1)}
        className="absolute bottom-[calc(24px+env(safe-area-inset-bottom))] left-[calc(50%-46px)] h-[38px] w-[38px] rounded-[12px] bg-white text-black"
      >
        {"<"}
      </button>
      <button
        type="button"
        disabled={index === props.prints.length - 1}
        onClick={() => setIndex(index + 1)}
        className="absolute bottom-[calc(24px+env(safe-area-inset-bottom))] left-[calc(50%+8px)] h-[38px] w-[38px] rounded-[12px] bg-white text-black"
      >
        {">"}
      </button>
    </div>
  );
}
