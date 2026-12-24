import { Changes } from "../kit/out/kit.js";

/** The Changes panel on its own, at the width a window gives it. */
export function ChangesPanel({
  state = "ready",
  scopeMenu = false,
}: {
  /** `ready` has a message, `empty` waits for one, `checks` has a pull request failing, `merged` is after it lands. */
  readonly state?: "ready" | "empty" | "checks" | "merged";
  readonly scopeMenu?: boolean;
}) {
  return <Changes alone state={state} scopeMenu={scopeMenu} />;
}
