import { Kbd } from "@nyte-ai/ui/kbd";

export function Component() {
  return (
    <>
      <Kbd keys={["⌘", "K"]} variant="keycap" size="md" />
      <Kbd keys={["⌘", "K"]} variant="keycap" size="md" held />
      <Kbd keys={["⌘", "K"]} variant="keycap" size="md" disabled />
    </>
  );
}
