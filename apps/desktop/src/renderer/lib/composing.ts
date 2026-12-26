const INPUT_METHOD_KEY = 229;

export function composes(event: Pick<KeyboardEvent, "isComposing" | "keyCode">): boolean {
  return event.isComposing || event.keyCode === INPUT_METHOD_KEY;
}
