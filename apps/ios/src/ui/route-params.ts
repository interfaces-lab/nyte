/** A route param's value. Expo Router hands a repeated param over as an array; the first wins. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
