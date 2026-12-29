import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { Dialog } from "@nyte-ai/ui/dialog";
import { useState } from "react";

const zones = Intl.supportedValuesOf("timeZone");

/** Expands the sheet on search and keeps the close action outside the list. */
export function Component() {
  const [zone, setZone] = useState("Europe/London");
  const [point, setPoint] = useState<number | string>(0.5);
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const matches = zones.filter((name) => name.toLowerCase().includes(search));

  return (
    <Dialog.Root
      placement="bottom"
      snapPoints={[0.5, 1]}
      snapPoint={point}
      onSnapPointChange={setPoint}
      onOpenChangeComplete={(open) => {
        if (!open) setQuery("");
      }}
    >
      <Dialog.Trigger render={<Button variant="outline">{zone}</Button>} />
      <Dialog.Popup>
        <Dialog.Handle />
        <Dialog.Title>Time Zone</Dialog.Title>
        <Input
          aria-label="Search time zones"
          placeholder="Search time zones"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setPoint(1)}
        />
        <Dialog.Scroll>
          {matches.length === 0 && <p>No time zones found.</p>}
          {matches.map((name) => (
            <Row key={name} interactive selected={name === zone}>
              <Dialog.Close
                onClick={() => setZone(name)}
                render={
                  <Row.Primary aria-current={name === zone}>
                    <Row.Label>{name}</Row.Label>
                  </Row.Primary>
                }
              />
            </Row>
          ))}
        </Dialog.Scroll>
        <Dialog.Close render={<Button variant="outline">Cancel</Button>} />
      </Dialog.Popup>
    </Dialog.Root>
  );
}
