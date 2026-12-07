import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { useState } from "react";

export function Component() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="solid" tone="danger" onClick={() => setOpen(true)}>
        Delete chat
      </Button>
      <ConfirmDialog
        open={open}
        title="Delete chat"
        confirmLabel="Delete chat"
        description="This permanently deletes the chat and its entire history. You can't undo this."
        onOpenChange={setOpen}
        onConfirm={() => setOpen(false)}
      />
    </>
  );
}
