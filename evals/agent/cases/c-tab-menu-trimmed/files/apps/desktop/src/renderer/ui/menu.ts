export type MenuItem =
  | { readonly kind: "action"; readonly label: string; readonly run: () => void }
  | { readonly kind: "separator" };

export type Point = { readonly x: number; readonly y: number };
