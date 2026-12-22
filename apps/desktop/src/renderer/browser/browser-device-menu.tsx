import { create } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import type { BrowserEmulation } from "../../shared/browser-contract.ts";
import { deviceName, DEVICES, namesDevice } from "./browser-device.ts";

const FIT = "fit";

const SYSTEM = "system";

const styles = create({ menu: { minWidth: 220 } });

/** Picks the screen size and the light or dark appearance the page is shown with. */
export function DeviceMenu({
  emulation,
  onChange,
}: {
  readonly emulation: BrowserEmulation;
  readonly onChange: (emulation: BrowserEmulation) => void;
}): ReactElement {
  const { device, scheme } = emulation;

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="sm"
            iconOnly
            icon="devices"
            aria-label="Screen and Appearance"
            title="Screen and Appearance"
          />
        }
      />
      <MenuContent align="end" xstyle={styles.menu}>
        <MenuRadioGroup
          value={deviceName(device) ?? FIT}
          onValueChange={(value) => {
            if (!namesDevice(value)) {
              onChange({ ...emulation, device: null });

              return;
            }
            const { width, height, mobile } = DEVICES[value];

            onChange({ ...emulation, device: { width, height, mobile } });
          }}
        >
          <MenuGroupLabel>Screen</MenuGroupLabel>
          <MenuRadioItem value={FIT} icon="expand">
            Fit Panel
          </MenuRadioItem>
          {Object.entries(DEVICES).map(([name, { label, icon, width, height }]) => (
            <MenuRadioItem key={name} value={name} icon={icon}>
              {label} {width} × {height}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuItem
          icon="refresh"
          disabled={device === null}
          onClick={() => {
            if (device === null) return;

            onChange({
              ...emulation,
              device: { ...device, width: device.height, height: device.width },
            });
          }}
        >
          Rotate
        </MenuItem>
        <MenuSeparator />
        <MenuRadioGroup
          value={scheme ?? SYSTEM}
          onValueChange={(value) =>
            onChange({ ...emulation, scheme: value === "light" || value === "dark" ? value : null })
          }
        >
          <MenuGroupLabel>Appearance</MenuGroupLabel>
          <MenuRadioItem value={SYSTEM} icon="computer">
            System
          </MenuRadioItem>
          <MenuRadioItem value="light" icon="sun">
            Light
          </MenuRadioItem>
          <MenuRadioItem value="dark" icon="moon">
            Dark
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
