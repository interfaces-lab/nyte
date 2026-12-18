import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";

/**
 * A value main keeps: what `read` answers, then each one `watch` hands over. A change heard before
 * `read` answers wins, so a late first answer can't undo it. Nothing until either arrives.
 */
export function useShellValue<T>(
  read: () => Promise<T>,
  watch: (listener: (value: T) => void) => () => void,
): T | undefined {
  const [value, setValue] = useState<T>();

  useMountEffect(() => {
    let heard = false;
    let live = true;
    const stop = watch((next) => {
      heard = true;
      setValue(() => next);
    });

    void read().then(
      (first) => {
        if (live && !heard) setValue(() => first);
      },
      () => undefined,
    );

    return () => {
      live = false;
      stop();
    };
  });

  return value;
}
