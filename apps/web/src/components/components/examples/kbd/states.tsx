import { Kbd } from "@nyte-ai/ui/kbd";

export function Component() {
  return (
    <>
      <Kbd keys={["⌘", "K"]} keycap size="md" />
      <Kbd keys={["⌘", "K"]} keycap size="md" held />
      <Kbd keys={["⌘", "K"]} keycap size="md" disabled />
    </>
  );
}
