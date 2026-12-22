import type { BrowserDevice, BrowserEmulation } from "../../shared/browser-contract.ts";
import type { GuestSlot } from "./browser-guests.tsx";

type Rect = GuestSlot["rect"];

/** The screens Design Mode shows a page at, each as it is usually held. */
export const DEVICES = {
  phone: { label: "Phone", icon: "phone", width: 390, height: 844, mobile: true },
  "small-phone": { label: "Small Phone", icon: "phone", width: 360, height: 640, mobile: true },
  tablet: { label: "Tablet", icon: "devices", width: 820, height: 1180, mobile: true },
  laptop: { label: "Laptop", icon: "laptop", width: 1280, height: 800, mobile: false },
  desktop: { label: "Desktop", icon: "imac", width: 1920, height: 1080, mobile: false },
} as const satisfies Record<string, BrowserDevice & { label: string; icon: string }>;

export type DeviceName = keyof typeof DEVICES;

export function namesDevice(value: unknown): value is DeviceName {
  return typeof value === "string" && Object.hasOwn(DEVICES, value);
}

/** Which of the screens a page is shown at, turned on its side or not. */
export function deviceName(device: BrowserDevice | null): DeviceName | undefined {
  if (device === null) return undefined;

  return Object.keys(DEVICES)
    .filter(namesDevice)
    .find((name) => {
      const { width, height } = DEVICES[name];

      return (
        Math.min(width, height) === Math.min(device.width, device.height) &&
        Math.max(width, height) === Math.max(device.width, device.height)
      );
    });
}

const SCHEMES = { light: "Light", dark: "Dark" } as const;

/** What a page is told of its screen, in words, such as "Phone 390 × 844, Dark". */
export function describeEmulation({ device, scheme }: BrowserEmulation): string {
  const name = deviceName(device);

  return [
    ...(device === null
      ? []
      : [
          `${name === undefined ? "" : `${DEVICES[name].label} `}${String(device.width)} × ${String(device.height)}`,
        ]),
    ...(scheme === null ? [] : [SCHEMES[scheme]]),
  ].join(", ");
}

const MARGIN = 12;

/** Where the page goes in its tab: over all of it, or as a screen shrunk to fit in the middle. */
export function placePage(
  tab: Rect,
  device: BrowserDevice | null,
): { readonly rect: Rect; readonly scale: number } {
  if (device === null) return { rect: tab, scale: 1 };
  const scale = Math.min(
    1,
    Math.max(1, tab.width - 2 * MARGIN) / device.width,
    Math.max(1, tab.height - 2 * MARGIN) / device.height,
  );
  const width = device.width * scale;
  const height = device.height * scale;

  return {
    rect: {
      x: Math.round(tab.x + (tab.width - width) / 2),
      y: Math.round(tab.y + (tab.height - height) / 2),
      width,
      height,
    },
    scale,
  };
}
