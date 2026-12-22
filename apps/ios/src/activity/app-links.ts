import { resolveScheme } from "expo-linking";

export function appLink(path: string): string {
  return `${resolveScheme({})}://${path}`;
}
