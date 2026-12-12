/** A web contents ID that names one app window. */
export type HostWindow = number;

export type BrowserHolder =
  | { readonly kind: "tab"; readonly window: HostWindow }
  | { readonly kind: "session"; readonly session: string };

export function holderKey(holder: BrowserHolder): string {
  return holder.kind === "session"
    ? `session:${holder.session}`
    : `${holder.kind}:${String(holder.window)}`;
}
