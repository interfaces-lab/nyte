import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";

export function Component() {
  return (
    <Dialog.Root>
      <Dialog.Trigger render={<Button variant="outline">Rename Session</Button>} />
      <Dialog.Popup>
        <Dialog.Header>
          <Dialog.Title>Rename Session</Dialog.Title>
          <Dialog.Description>
            The name shows in the sidebar and in the window title.
          </Dialog.Description>
        </Dialog.Header>
        <Dialog.Footer>
          <Dialog.Close render={<Button variant="outline">Cancel</Button>} />
          <Dialog.Close
            render={
              <Button variant="solid" tone="primary">
                Save
              </Button>
            }
          />
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
