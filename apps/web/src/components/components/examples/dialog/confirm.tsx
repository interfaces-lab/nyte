import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { useState } from "react";

export function Component() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="solid" tone="danger" onClick={() => setOpen(true)}>
        Delete Chat
      </Button>
      <ConfirmDialog
        open={open}
        title="Delete Chat"
        confirmLabel="Delete Chat"
        description="This permanently deletes the chat and its entire history. You can't undo this."
        onClose={() => setOpen(false)}
        onConfirm={() => setOpen(false)}
      />
    </>
  );
}
