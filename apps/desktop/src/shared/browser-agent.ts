/** A web contents ID that names one app window. */
export type HostWindow = number;

export type BrowserOwner =
  | { readonly kind: "home" }
  | { readonly kind: "project"; readonly path: string };

export type BrowserHolder =
  | { readonly kind: "tab"; readonly window: HostWindow }
  | { readonly kind: "session"; readonly session: string };

export function ownerPath(owner: BrowserOwner): string | null {
  return owner.kind === "home" ? null : owner.path;
}

export function holderKey(holder: BrowserHolder): string {
  return holder.kind === "session"
    ? `session:${holder.session}`
    : `${holder.kind}:${String(holder.window)}`;
}
