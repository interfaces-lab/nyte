import { GlassSurface } from "./glass.tsx";
import { HeaderTitle } from "./header-title.tsx";

/**
 * Temporary: the glass title in the floating bars of the canvas and markup screens. Delete it when
 * those screens move their bars into the native header, where `HeaderTitle` needs no glass.
 */
export function LegacyFloatingTitle({ title }: { title: string }) {
  return (
    <GlassSurface>
      <HeaderTitle title={title} />
    </GlassSurface>
  );
}
