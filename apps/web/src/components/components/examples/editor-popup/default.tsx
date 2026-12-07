import { Button } from "@nyte-ai/ui/button";
import { EditorPopup, EditorPopupSection, EditorPopupSignature } from "@nyte-ai/ui/editor/popup";
import type { EditorPopupAnchor } from "@nyte-ai/ui/editor/popup";
import { useState } from "react";

export function Component() {
  const [anchor, setAnchor] = useState<EditorPopupAnchor | null>(null);

  return (
    <>
      <Button variant="outline" onClick={(event) => setAnchor(event.currentTarget)}>
        Show documentation
      </Button>
      {anchor && (
        <EditorPopup anchor={anchor} label="Documentation" onClose={() => setAnchor(null)}>
          <EditorPopupSignature>
            func (mux *ServeMux) Handle(pattern string, handler Handler)
          </EditorPopupSignature>
          <EditorPopupSection>
            Handle registers the handler for the given pattern.
          </EditorPopupSection>
        </EditorPopup>
      )}
    </>
  );
}
