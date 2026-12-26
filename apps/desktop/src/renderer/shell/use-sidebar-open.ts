import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";

const NO_ROOM_BESIDE_A_CHAT = "(max-width: 620px)";

const noRoom = (): MediaQueryList => window.matchMedia(NO_ROOM_BESIDE_A_CHAT);

/** The sidebar folds away in a window too narrow for it, and comes back once there is room. */
export function useSidebarOpen(initial: boolean): readonly [boolean, () => void] {
  const [sidebar, setSidebar] = useState(() => {
    const folded = initial && noRoom().matches;

    return { open: initial && !folded, folded };
  });

  useMountEffect(() => {
    const room = noRoom();
    const change = (): void =>
      setSidebar(({ open, folded }) =>
        room.matches ? { open: false, folded: open } : { open: open || folded, folded: false },
      );

    room.addEventListener("change", change);

    return () => room.removeEventListener("change", change);
  });

  return [sidebar.open, () => setSidebar(({ open }) => ({ open: !open, folded: false }))];
}
