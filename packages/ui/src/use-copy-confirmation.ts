import { useRef, useState } from "react";

const CONFIRM_MS = 2000;

/**
 * Copies text to the clipboard and reports how it went: `copied` for two
 * seconds after a copy, `failed` until the next try. A promise of text goes
 * to the clipboard as it is, so text that loads on demand still copies
 * within the click, as Safari requires.
 */
export function useCopyConfirmation(): {
  readonly status: "idle" | "copied" | "failed";
  readonly copy: (text: string | Promise<string>) => void;
} {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const latest = useRef(0);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);

  const copy = (text: string | Promise<string>) => {
    const attempt = ++latest.current;
    const write = new Promise<void>((resolve) => {
      resolve(
        typeof text === "string"
          ? navigator.clipboard.writeText(text)
          : navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]),
      );
    });

    clearTimeout(reset.current);
    void write.then(
      () => {
        if (attempt !== latest.current) return;
        setStatus("copied");
        reset.current = setTimeout(() => setStatus("idle"), CONFIRM_MS);
      },
      () => {
        if (attempt === latest.current) setStatus("failed");
      },
    );
  };

  return { status, copy };
}
