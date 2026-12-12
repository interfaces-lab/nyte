import { resolveScheme } from "expo-linking";

/** `path` under the variant's own scheme, such as `nyte-dev://host/<server>`. */
export function appLink(path: string): string {
  return `${resolveScheme({})}://${path}`;
}
