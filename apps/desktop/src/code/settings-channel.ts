/** The IPC channels a Code window reads, writes and follows the device settings on. */
export const CODE_SETTINGS_CHANNEL = {
  read: "nyte:code-settings:read",
  write: "nyte:code-settings:write",
  changed: "nyte:code-settings:changed",
  fonts: "nyte:code-settings:fonts",
} as const;
