import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";

export function Component() {
  return (
    <>
      <SymbolKindGlyph kind="method" />
      <SymbolKindGlyph kind="interface" />
      <SymbolKindGlyph kind="enumMember" />
      <SymbolKindGlyph kind="module" />
      <SymbolKindGlyph kind="string" />
    </>
  );
}
