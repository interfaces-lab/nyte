import { Breadcrumbs } from "@nyte-ai/ui/breadcrumbs";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { useState } from "react";

const FILES = ["button.tsx", "card.tsx", "menu.tsx", "stack.tsx"];

export function Component() {
  const [file, setFile] = useState("button.tsx");

  return (
    <Breadcrumbs size="sm" aria-label="Breadcrumb">
      <Breadcrumbs.Crumb title="packages/ui">ui</Breadcrumbs.Crumb>
      <Breadcrumbs.Crumb title="packages/ui/src">src</Breadcrumbs.Crumb>
      <Menu>
        <MenuTrigger
          render={
            <Breadcrumbs.Crumb current icon={<FileTypeIcon path={file} />}>
              {file}
            </Breadcrumbs.Crumb>
          }
        />
        <MenuContent align="start">
          <MenuRadioGroup value={file} onValueChange={(next) => setFile(String(next))}>
            {FILES.map((name) => (
              <MenuRadioItem key={name} value={name} leading={<FileTypeIcon path={name} />}>
                {name}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </Breadcrumbs>
  );
}
