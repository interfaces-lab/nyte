import { FileTypeIcon, FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";

export function Component() {
  return (
    <>
      <FileTypeIconSprite />
      <FileTypeIcon path="src/app.ts" />
      <FileTypeIcon path="src/button.tsx" />
      <FileTypeIcon path="package.json" />
      <FileTypeIcon path="README.md" />
    </>
  );
}
