import { Breadcrumbs } from "@nyte-ai/ui/breadcrumbs";
import { FileTypeIcon, FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";

export function Component() {
  return (
    <>
      <FileTypeIconSprite />
      <Breadcrumbs aria-label="File path">
        <Breadcrumbs.Crumb title="packages">packages</Breadcrumbs.Crumb>
        <Breadcrumbs.Crumb title="packages/ui/src">src</Breadcrumbs.Crumb>
        <Breadcrumbs.Crumb
          current
          title="packages/ui/src/button.tsx"
          icon={<FileTypeIcon path="button.tsx" />}
        >
          button.tsx
        </Breadcrumbs.Crumb>
      </Breadcrumbs>
    </>
  );
}
