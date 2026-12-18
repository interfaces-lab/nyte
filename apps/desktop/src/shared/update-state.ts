export type UpdateChannel = "stable" | "nightly";

export type UpdateState =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "current" }
  | { readonly kind: "unreachable"; readonly message: string }
  | { readonly kind: "downloading"; readonly version: string; readonly percent: number }
  | { readonly kind: "ready"; readonly version: string }
  | { readonly kind: "installing"; readonly version: string }
  | { readonly kind: "failed"; readonly version: string; readonly message: string };

/** What runs on the server: chats with a run going, and terminal commands still running. */
export interface ServerActivity {
  readonly runs: number;
  readonly jobs: number;
}
